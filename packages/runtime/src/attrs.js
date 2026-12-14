import { options } from 'preact';
import { computed, signal } from '@preact/signals';
import { domEffect, write } from './props.js';

/** @typedef {import('@preact/signals').Signal} Signal */

/**
 * A hole in a host attribute. Like `$hole`, but a computed it returns is
 * bound by this module rather than `@preact/signals`, whose binding writes
 * values its own way (`title="null"`, `role="false"`, `width` as a property):
 * updates go through Preact's own prop logic instead.
 *
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
export function $attr(fn) {
	// Server renders never update: write the value as is.
	if (options.__s) return fn();
	const c = computed(fn);
	const value = c.peek();
	if (!c.s) return value;
	if (!take) install();
	attrs.add(c);
	return /** @type {any} */ (c);
}

/** Computeds `$attr` returned, which this module binds. */
const attrs = new WeakSet();

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Bind prop `name` of `dom` to an `$attr` computed: an effect that writes
 * each new value after the render pass, the way Preact's diff would, and
 * writes it back into the rendered props so the next diff compares against
 * what the DOM has (as `@preact/signals` does for its bindings). The value
 * last written is kept per element: one vnode rendered in two places shares
 * its props.
 * @param {any} dom
 * @param {string} name
 * @param {Signal} source
 * @param {Record<string, any>} props
 */
function bind(dom, name, source, props) {
	const svg = dom.namespaceURI == SVG;
	const current = signal(source);
	let last = props[name];
	return {
		/** @param {Signal} next @param {Record<string, any>} nextProps */
		update(next, nextProps) {
			// New props were diffed against the old ones, so the DOM has their
			// value. A clone sharing the old props wasn't: the value just put in
			// them may still have to be written.
			if (nextProps !== props) {
				props = nextProps;
				last = props[name];
			}
			current.value = next;
		},
		dispose: domEffect(() => {
			const value = current.value.value;
			if (value === last) return;
			const old = last;
			props[name] = last = value;
			write(dom, name, value, old, svg);
		})
	};
}

// `@preact/signals` (imported above) has installed these hooks already, so
// ours run first: `$attr` computeds are taken out of the props, and their
// current value put in, before its own diff hook collects signal props.
/** @type {WeakMap<object, Record<string, Signal>>} */
const taken = new WeakMap();
/** @param {any} vnode */
function takeProps(vnode) {
	if (typeof vnode.type == 'string') {
		const props = vnode.props;
		// A vnode rendered again (in a second place, say) has the computeds
		// taken out of its props already.
		let ours = taken.get(props);
		for (const name in props) {
			const value = props[name];
			if (attrs.has(value)) (ours || (ours = Object.create(null)))[name] = value;
		}
		if (ours) {
			taken.set(props, ours);
			for (const name in ours) props[name] = ours[name].peek();
		}
		vnode.__poa = ours;
	}
}

// Installing on the first live binding lets a text-only bundle drop the
// prop writer and avoids scanning host props before any binding exists.
/** @type {typeof takeProps | undefined} */
export let take;
function install() {
	take = takeProps;
	const prevDiff = /** @type {(vnode: any) => void} */ (options.__b);
	options.__b = vnode => {
		takeProps(vnode);
		prevDiff(vnode);
	};

	const prevDiffed = /** @type {(vnode: any) => void} */ (options.diffed);
	options.diffed = vnode => {
		const dom = vnode.__e;
		// No DOM while rendering to a string.
		if (typeof vnode.type == 'string' && dom) {
			const ours = vnode.__poa;
			let bound = dom.__poa;
			if (bound) {
				for (const name in bound) {
					if (!ours || !(name in ours)) {
						bound[name].dispose();
						delete bound[name];
					}
				}
			}
			if (ours) {
				if (!bound) bound = dom.__poa = Object.create(null);
				for (const name in ours) {
					if (bound[name]) bound[name].update(ours[name], vnode.props);
					else bound[name] = bind(dom, name, ours[name], vnode.props);
				}
			}
		}
		prevDiffed(vnode);
	};

	const prevUnmount = /** @type {(vnode: any) => void} */ (options.unmount);
	options.unmount = vnode => {
		if (typeof vnode.type == 'string') {
			const dom = vnode.__e;
			const bound = dom && dom.__poa;
			if (bound) {
				dom.__poa = undefined;
				for (const name in bound) bound[name].dispose();
			}
		}
		prevUnmount(vnode);
	};
}
