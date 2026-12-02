import { options } from 'preact';
import { useEffect, useLayoutEffect, useMemo } from 'preact/hooks';
import { Signal, computed, effect, signal } from '@preact/signals';
import { LEGACY } from './env.js';
import { domEffect, write } from './props.js';

/**
 * Evaluate a JSX expression in its own reactive scope.
 *
 * The expression runs once, untracked, so the rendering component does not
 * subscribe to the signals it reads. When it did read signals, the computed
 * is returned and `@preact/signals` binds it straight to the DOM: a text
 * node, an attribute, or a `ReactiveTextNode` that re-renders on its own for
 * vnode values. When it read none, the plain value is returned and nothing
 * changes compared to the untransformed code.
 *
 * A fresh computed per render is intentional: the closure captures this
 * render's props and state, and the component re-renders (and recreates the
 * hole) whenever those change.
 *
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
export function $hole(fn) {
	const c = computed(fn);
	const value = c.peek();
	// `_sources` (mangled `s`) is the head of the computed's dependency list.
	return c.s ? c : value;
}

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
	const c = computed(fn);
	const value = c.peek();
	if (!c.s) return value;
	attrs.add(c);
	return /** @type {any} */ (c);
}

/** Computeds `$attr` returned, which this module binds. */
const attrs = new WeakSet();

/**
 * A hole rendered as a child. `@preact/signals` renders a text computed's
 * falsy values as nothing, where Preact renders `NaN` and `0n`: hand it
 * those as strings, which render the same.
 *
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
export function $text(fn) {
	return $hole(() => {
		const value = fn();
		return /** @type {any} */ (value !== value || typeof value == 'bigint' ? '' + value : value);
	});
}

/**
 * A derived constant (`const doubled = count.value * 2`) whose reads all moved
 * into holes.
 *
 * @template T
 * @param {() => T} fn
 */
export function $derive(fn) {
	const c = computed(fn);
	// Evaluate where the declaration was, like the initializer it replaces.
	c.peek();
	return c;
}

/**
 * The signal behind a `useState`/`useReducer` call the hooks transform
 * rewrote. Returns `[signal, setter]`, both stable for the component's
 * lifetime.
 *
 * Writes commit right away. Code later in the same handler still sees the
 * previous value, because every function created during render starts by
 * snapshotting the state it reads; committing before Preact's render queue
 * runs lets ancestors re-render their holes in the same pass as hook updates
 * from the same handler, instead of a child seeing half of them. Actions go
 * through the latest render's reducer, like `useReducer`.
 *
 * Held with `useMemo`, not `useState`: the setter never runs, and a
 * `useState` call alone makes preact/hooks wrap `shouldComponentUpdate` and
 * @preact/signals mark the component as having hook state, which turns off
 * its bail-out for signal-driven components.
 *
 * @template S, A
 * @param {(state: S, action: A) => S} reducer
 * @param {S | (() => S)} initial
 * @param {(arg: any) => S} [init]
 */
function useSignalState(reducer, initial, init) {
	const hook = useMemo(() => {
		const state = signal(init ? init(initial) : typeof initial == 'function' ? initial() : initial);
		const dispatch = action => {
			const prev = state.peek();
			const next = hook.reducer(prev, action);
			// Like Preact 11's hooks, `NaN` to `NaN` is no update (10's compare
			// with `!==`, and so do signals). Signals ignore `-0` to `0` either
			// way, where hooks would re-render.
			if (LEGACY ? prev !== next : !Object.is(prev, next)) state.value = next;
		};
		return { reducer, pair: [state, dispatch] };
	}, []);
	hook.reducer = reducer;
	return hook.pair;
}

const applyUpdate = (state, update) => (typeof update == 'function' ? update(state) : update);

/**
 * @template S
 * @param {S | (() => S)} initial
 */
export function $useState(initial) {
	return useSignalState(applyUpdate, initial);
}

/**
 * @template S, A
 * @param {(state: S, action: A) => S} reducer
 * @param {any} initial
 * @param {(arg: any) => S} [init]
 */
export function $useReducer(reducer, initial, init) {
	// `useReducer` never treats the initial value as a lazy initializer.
	return useSignalState(reducer, init ? initial : () => initial, init);
}

/**
 * A `useMemo` whose result is only read in reactive scopes. The value is a
 * computed that recomputes when one of the `sources` (dependencies that are
 * signals now) changes; the remaining dependencies recreate it like
 * `useMemo` would.
 *
 * @template T
 * @param {() => T} fn
 * @param {unknown[]} deps
 * @param {import('@preact/signals').ReadonlySignal[]} [sources]
 */
export function $useMemo(fn, deps, sources = []) {
	[deps, sources] = split(deps, sources);
	return useMemo(
		() =>
			computed(() => {
				for (const source of sources) source.value;
				return fn();
			}),
		deps
	);
}

/**
 * The compiler moves every `x.value` dependency to `sources`, but only
 * signals can be followed: anything else goes back to being an ordinary
 * dependency, compared by its current `.value`.
 * @param {unknown[]} deps
 * @param {any[]} sources
 * @returns {[unknown[], import('@preact/signals').Signal[]]}
 */
function split(deps, sources) {
	let signals = sources;
	for (const source of sources) {
		if (!(source instanceof Signal)) {
			if (signals === sources) {
				signals = sources.filter(s => s instanceof Signal);
				deps = deps.slice();
			}
			deps.push(source.value);
		}
	}
	return [deps, signals];
}

/**
 * An effect whose dependencies include converted state. The remaining
 * dependencies work as before; when one of the `sources` signals changes the
 * effect re-runs (cleanup first) with the latest render's callback, which
 * reads the same values a re-render would have given it.
 *
 * @param {typeof useEffect} hook
 * @param {boolean} layout
 * @param {() => any} fn
 * @param {unknown[]} deps
 * @param {import('@preact/signals').Signal[]} sources
 */
function useReactiveEffect(hook, layout, fn, deps, sources) {
	[deps, sources] = split(deps, sources);
	const latest = useMemo(() => ({ fn, deps, epoch: 0, sources: signal(sources) }), []);
	latest.fn = fn;
	// A render that changes `deps` re-runs the hook itself; a re-run queued by
	// the previous instance must not run against the new callback first.
	if (changed(deps, latest.deps)) latest.epoch++;
	latest.deps = deps;
	// Memos and derived values are new signals after some renders: point the
	// watcher at this render's ones. Re-runs still compare values.
	if (changed(sources, latest.sources.peek())) latest.sources.value = sources;
	hook(() => {
		const read = () => latest.sources.peek().map(source => source.peek());
		const epoch = latest.epoch;
		let values = read(),
			cleanup = latest.fn(),
			active = true,
			pending = false;
		const run = () => {
			pending = false;
			const next = read();
			if (!active || epoch !== latest.epoch || !changed(next, values)) return;
			values = next;
			if (typeof cleanup == 'function') cleanup();
			cleanup = latest.fn();
		};
		const dispose = effect(() => {
			for (const source of latest.sources.value) source.value;
			if (!pending) {
				pending = true;
				afterUpdate(layout, run);
			}
		});
		return () => {
			active = false;
			dispose();
			if (typeof cleanup == 'function') cleanup();
		};
	}, deps);
}

/** Whether two dependency lists differ, like hooks compare them. */
const changed = (next, prev) =>
	next.length !== prev.length || next.some((value, i) => (LEGACY ? value !== prev[i] : !Object.is(value, prev[i])));

/**
 * Like preact/hooks' fallback when `options.requestAnimationFrame` is unset:
 * the next frame, or 35ms without one.
 */
function afterNextFrame(cb) {
	const hasRaf = typeof requestAnimationFrame == 'function';
	let raf;
	const done = () => {
		clearTimeout(timeout);
		if (hasRaf) cancelAnimationFrame(raf);
		setTimeout(cb);
	};
	const timeout = setTimeout(done, 35);
	if (hasRaf) raf = requestAnimationFrame(done);
}

/** @param {() => void} cb */
const twoMicrotasks = cb => queueMicrotask(() => queueMicrotask(cb));

/**
 * Schedule an effect re-run once the DOM reflects the change.
 * @preact/signals flushes its DOM bindings through
 * `options.requestAnimationFrame` (or two microtasks) from the batch that
 * changed the source, which is where this is called from too; a second hop
 * of the same scheduler lands behind that flush and behind renders queued
 * on microtasks. Passive effects then wait for the next frame like
 * `useEffect` does.
 * @param {boolean} layout
 * @param {() => void} cb
 */
function afterUpdate(layout, cb) {
	const raf = options.requestAnimationFrame;
	if (raf) raf(() => raf(cb));
	else if (layout) twoMicrotasks(() => twoMicrotasks(cb));
	else afterNextFrame(cb);
}

/**
 * @param {() => any} fn
 * @param {unknown[]} deps
 * @param {import('@preact/signals').Signal[]} sources
 */
export function $useEffect(fn, deps, sources) {
	useReactiveEffect(useEffect, false, fn, deps, sources);
}

/**
 * @param {() => any} fn
 * @param {unknown[]} deps
 * @param {import('@preact/signals').Signal[]} sources
 */
export function $useLayoutEffect(fn, deps, sources) {
	useReactiveEffect(useLayoutEffect, true, fn, deps, sources);
}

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
const prevDiff = /** @type {(vnode: any) => void} */ (options.__b);
options.__b = vnode => {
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
