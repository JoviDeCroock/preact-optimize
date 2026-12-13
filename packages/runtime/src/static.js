import { Fragment, createElement, isValidElement, options } from 'preact';
import { LEGACY } from './env.js';

const HAS_DOM = typeof document != 'undefined';

/** Props objects of hoisted vnodes, which their clones share. */
const hoisted = new WeakSet();

/**
 * A hoisted (static) JSX tree: `_h || $static(() => <jsx />, v => (_h = v), 1)`.
 *
 * On the client the tree is created once, prepared for reuse and cached
 * through `set`. While rendering to a string (render-to-string sets
 * `options._skipEffects`, mangled `__s`) or without a DOM it is created fresh
 * every time and never cached: render-to-string writes its state (parent,
 * component, suspension) onto the vnodes it renders, which a shared tree
 * would carry into the next render or request.
 *
 * `wrap` says the tree is rendered where it stands (a host element's or a
 * component's returned children), not handed to code that may inspect it as
 * `children`: only then may a host root be wrapped in a Fragment.
 *
 * Code compiled by earlier versions calls `$static(vnode)`.
 *
 * @template T
 * @param {T | (() => T)} make
 * @param {(vnode: T) => T} [set]
 * @param {number} [wrap]
 * @returns {T}
 */
export function $static(make, set, wrap) {
	if (typeof make != 'function') return prepare(make, 1);
	const vnode = /** @type {() => T} */ (make)();
	if (!HAS_DOM || /** @type {any} */ (options).__s) return vnode;
	return /** @type {(vnode: T) => T} */ (set)(prepare(vnode, wrap));
}

/**
 * Prepare a hoisted vnode for reuse across renders.
 *
 * Preact clones vnodes whose `_depth` (mangled `__b`) is already set, the same
 * trick `@preact/signals` uses for `Signal.prototype`. Without it the first
 * render would adopt the shared objects and pin that render's DOM and vnode
 * tree to the module for the lifetime of the app, so every vnode in the tree
 * is marked.
 *
 * Clones keep the hoisted vnode's `_original`, which Preact's strict-equality
 * bail compares. Preact 10 bails on host elements too; 11 only bails on
 * component vnodes. There, host elements with element children are wrapped
 * in a Fragment (keeping their key), so the whole subtree is skipped on
 * re-render instead of re-diffed, as are elements with signal props. Other
 * leaves and text-only elements aren't: re-diffing them (props are the same
 * object) is cheaper than mounting and unmounting a Fragment, which adds up
 * in lists.
 *
 * @param {any} vnode
 * @param {number} [wrap]
 */
function prepare(vnode, wrap) {
	if (!installed) install();
	mark(vnode);
	const children = vnode.props.children;
	// `__np` holds the props `@preact/signals` bound to signals: a re-diffed
	// clone has lost them, which would drop the bindings, so keep it skipped.
	if (
		wrap &&
		!LEGACY &&
		typeof vnode.type == 'string' &&
		((children != null && typeof children == 'object') || vnode.__np)
	) {
		vnode = createElement(Fragment, { key: vnode.key }, vnode);
		vnode.__b = 1;
	}
	return vnode;
}

/** @param {any} vnode */
function mark(vnode) {
	if (Array.isArray(vnode)) {
		vnode.forEach(mark);
	} else if (
		vnode != null &&
		typeof vnode == 'object' &&
		isValidElement(vnode) &&
		Object.prototype.hasOwnProperty.call(vnode, 'type')
	) {
		// Preact's own check rules out other objects handed to a component;
		// signals pass it (they render as vnodes too) but define `type` and
		// these on their prototype.
		vnode.__b = 1;
		hoisted.add(vnode.props);
		mark(vnode.props.children);
	}
}

// A component that suspends while re-rendering on its own (from context, or
// its state) is re-rendered by Preact's `renderComponent`, which restores the
// vnode's `_original` after the render threw. When the boundary retries
// (preact-iso's `ErrorBoundary` calls `forceUpdate()`), a hoisted vnode's
// clone carries that same `_original`, so Preact bails out and never renders
// it again. Clearing the original on the suspended vnode, and on its parents
// up to the boundary, makes the retry render them.

let installed = false;
/** @type {any[]} */
let suspended = [];

/**
 * Installed on first use rather than at import: preact-iso's error hook
 * doesn't call the previous one when it handles a suspension, so this one
 * has to run before it.
 */
function install() {
	installed = true;
	const o = /** @type {any} */ (options);
	const prevCatch = o.__e;
	o.__e = (/** @type {any} */ error, /** @type {any} */ vnode, /** @type {any[]} */ ...rest) => {
		if (error && typeof error.then == 'function') clearOriginals(vnode);
		prevCatch(error, vnode, ...rest);
	};
	const prevCommit = o.__c;
	o.__c = (/** @type {any[]} */ ...args) => {
		for (const vnode of suspended) vnode.__v = null;
		suspended = [];
		if (prevCommit) prevCommit(...args);
	};
}

/** @param {any} vnode The vnode that threw. */
function clearOriginals(vnode) {
	const path = [vnode];
	let seen = hoisted.has(vnode.props);
	// A component with a `_childDidSuspend` (mangled `__c`) is the boundary.
	for (let v = vnode.__; v && !(v.__c && v.__c.__c); v = v.__) {
		path.push(v);
		seen = seen || hoisted.has(v.props);
	}
	if (!seen) return;
	for (const v of path) v.__v = null;
	suspended.push(vnode);
}
