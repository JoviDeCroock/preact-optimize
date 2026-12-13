import { Component, options } from 'preact';
import { batch, effect } from '@preact/signals';
import { LEGACY } from './env.js';

// Preact's own prop logic, for nodes inside a block and for attributes bound
// to signals, which `@preact/signals` would set its own way.

/**
 * Write prop `name` the way Preact's diff would for a new value: `value` and
 * `checked` compare against the live DOM state, and skip null and undefined.
 * @param {any} node
 * @param {string} name
 * @param {any} value
 * @param {any} old The value last written.
 * @param {boolean} [svg]
 */
export function write(node, name, value, old, svg) {
	if (name == 'value' && node.localName == 'progress' && value == null) {
		node.removeAttribute(name);
	} else if (name == 'value') {
		// Always write a progress bar's 0 (indeterminate otherwise), and on
		// Preact 10 an option's changed value.
		if (
			value != undefined &&
			(value !== node.value ||
				(node.localName == 'progress' && !value) ||
				(LEGACY && node.localName == 'option' && value != old))
		) {
			setProp(node, name, value, old);
		}
	} else if (name == 'checked') {
		if (value != undefined && value != node.checked) setProp(node, name, value, old);
	} else {
		setProp(node, name, value, old, svg);
	}
}

// `@preact/signals` writes signal-bound DOM after a render pass rather than
// as soon as a signal changes, so a binding inside a conditional that the
// same change removes never runs against the new value. Bindings here go
// through the same kind of queue: an effect's notify (`_notify`, mangled `N`
// in signals-core, which `@preact/signals` overrides the same way) queues it.

/** @type {(this: any) => void} */
let notify;

/** @type {any[]} */
const queue = [];
/** Effects whose next run is synchronous (a render applying its values). */
let sync = 0;

const flush = () =>
	batch(() => {
		let inst;
		while ((inst = queue.shift())) notify.call(inst);
	});

/** @param {() => void} cb */
const twoMicrotasks = cb => queueMicrotask(() => queueMicrotask(cb));

/** @this {any} */
function notifyDom() {
	if (sync) notify.call(this);
	else if (queue.push(this) === 1) (/** @type {any} */ (options).requestAnimationFrame || twoMicrotasks)(flush);
}

/**
 * An effect that re-runs after the render pass that follows a change,
 * like `@preact/signals`' DOM bindings. Its first run is synchronous.
 * @param {() => void} fn
 */
export function domEffect(fn) {
	return effect(function () {
		// Capture signals' notifier before replacing it on our first effect.
		notify ||= this.N;
		this.N = notifyDom;
		fn();
	});
}

/**
 * Run `fn`, re-running any DOM effect it notifies right away.
 * @param {() => void} fn
 */
export function now(fn) {
	sync++;
	try {
		fn();
	} finally {
		sync--;
	}
}

const CAPTURE = /(PointerCapture)$|Capture$/i;
/**
 * Per listener prop name, the event it listens to and the one proxy every
 * block element attaches for it.
 * @type {Record<string, { event: string, capture: boolean, proxy: (e: any) => any }>}
 */
const listeners = {};
let clock = 0;

/** @param {string} name */
function listener(name) {
	let event = name.replace(CAPTURE, '$1');
	const capture = event != name;
	event = event.slice(2);
	if (event[0] < 'a') event = event.toLowerCase();
	return (listeners[name] = { event, capture, proxy: createProxy(name) });
}

/**
 * Preact's `setProperty`.
 * @param {Element & { __pl?: Record<string, any>, __pa?: Record<string, number> }} dom
 * @param {string} name
 * @param {any} value
 * @param {any} [oldValue]
 * @param {boolean} [svg] Whether `dom` is in the SVG namespace.
 */
export function setProp(dom, name, value, oldValue, svg) {
	if (name == 'style') {
		const style = /** @type {any} */ (dom).style;
		if (typeof value == 'string') {
			style.cssText = value;
			return;
		}
		if (typeof oldValue == 'string') style.cssText = oldValue = '';
		if (oldValue) for (const k in oldValue) if (!(value && k in value)) setStyle(style, k, '');
		if (value) {
			for (const k in value) if (!oldValue || value[k] != oldValue[k]) setStyle(style, k, value[k]);
		}
	} else if (name[0] == 'o' && name[1] == 'n') {
		(dom.__pl || (dom.__pl = {}))[name] = value;
		if (!value || !oldValue) {
			const { event, capture, proxy } = listeners[name] || listener(name);
			(dom.__pa || (dom.__pa = {}))[name] = clock;
			if (value) dom.addEventListener(event, proxy, capture);
			else dom.removeEventListener(event, proxy, capture);
		}
	} else {
		if (svg) {
			// Like Preact: `xlinkHref`/`xlink:href` and `className` set `href` and
			// `class`, always as attributes.
			name = name.replace(/xlink(H|:h)/, 'h').replace(/sName$/, 's');
		} else if (
			name != 'width' &&
			name != 'height' &&
			name != 'href' &&
			name != 'list' &&
			name != 'form' &&
			name != 'tabIndex' &&
			name != 'download' &&
			name != 'rowSpan' &&
			name != 'colSpan' &&
			name != 'role' &&
			name != 'popover' &&
			name in dom
		) {
			try {
				/** @type {any} */ (dom)[name] = value == null ? '' : value;
				return;
			} catch (e) {}
		}
		if (typeof value == 'function') return;
		if (value != null && (value !== false || name[4] == '-')) {
			dom.setAttribute(name, name == 'popover' && value == true ? '' : value);
		} else {
			dom.removeAttribute(name);
		}
	}
}

/** Preact 10 adds `px` to numbers for every style but these. */
const IS_NON_DIMENSIONAL = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i;
/**
 * Preact 11 doesn't, but `preact/compat` (which marks `Component` as React's)
 * adds it to a vnode's style object for every style but these. A block's
 * values never pass through its vnode hook, so add it here instead.
 */
const COMPAT_NON_DIMENSIONAL =
	/^(-|f[lo].*[^se]$|g.{5,}[^ps]$|z|o[pr]|(W.{5})?[lL]i.*(t|mp)$|an|(bo|s).{4}Im|sca|m.{6}[ds]|ta|c.*[st]$|wido|ini)/;

/** @param {CSSStyleDeclaration} style @param {string} key @param {any} value */
function setStyle(style, key, value) {
	if (value == null) value = '';
	if (key[0] == '-') style.setProperty(key, value);
	else if (typeof value == 'number' && px(key)) /** @type {any} */ (style)[key] = value + 'px';
	else /** @type {any} */ (style)[key] = value;
}

/** @param {string} key */
const px = key =>
	LEGACY
		? !IS_NON_DIMENSIONAL.test(key)
		: /** @type {any} */ (Component.prototype).isReactComponent && !COMPAT_NON_DIMENSIONAL.test(key);

/** @param {string} name */
function createProxy(name) {
	return function (/** @type {any} */ e) {
		// Skip listeners attached while this event was already dispatching,
		// like Preact does.
		if (e.__poc == null) e.__poc = clock++;
		else if (e.__poc < this.__pa[name]) return;
		const fn = this.__pl && this.__pl[name];
		if (fn) return fn(options.event ? options.event(e) : e);
	};
}
