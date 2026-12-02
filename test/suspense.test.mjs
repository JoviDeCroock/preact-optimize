// A hoisted component that suspends while re-rendering on its own, under
// preact-iso: in a file of its own, so the error hook `$static` installs on
// first use wraps preact-iso's, as in an app.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { h, render } from 'preact';
import { container, load, settle } from './harness.mjs';

const wait = (/** @type {number} */ ms) => new Promise(r => setTimeout(r, ms));

describe('hoisted components that suspend', () => {
	// preact-iso's router renders the matched route again on navigation; its
	// ErrorBoundary retries a suspended tree with `forceUpdate()`.
	const w = /** @type {any} */ (globalThis).window;
	for (const key of ['location', 'history', 'addEventListener', 'removeEventListener', 'PopStateEvent', 'MouseEvent']) {
		/** @type {any} */ (globalThis)[key] ??=
			typeof w[key] == 'function' && /^[a-z]/.test(key) ? w[key].bind(w) : w[key];
	}
	/** @type {any} */ (globalThis).scrollTo ??= () => {};

	const app = (
		/** @type {string} */ page
	) => `import { LocationProvider, Router, Route, ErrorBoundary, useRoute, useLocation } from 'preact-iso';
		export const stats = {};
		const cache = { '/a': 'A' };
		function Layout() {
			const { path } = useRoute();
			if (!(path in cache)) throw new Promise(r => setTimeout(r, 5)).then(() => { cache[path] = path.slice(1).toUpperCase(); });
			return <h1>{cache[path]}</h1>;
		}
		function Card({ children }) { return <section>{children}</section>; }
		function Page() { return <ErrorBoundary>{useRoute().path ? ${page} : null}</ErrorBoundary>; }
		function Grab() { stats.route = useLocation().route; return null; }
		export function App() { return <LocationProvider><Grab /><Router><Route path="/:p" component={Page} /></Router></LocationProvider>; }`;
	/** Navigate to a route that suspends, then back. */
	const run = async (/** @type {string} */ code, /** @type {any} */ via, /** @type {object} */ options) => {
		history.replaceState(null, '', '/a');
		const { module } = await load(code, via, options);
		const root = container();
		render(h(module.App, null), root);
		await settle();
		const html = [root.innerHTML];
		for (const path of ['/b', '/a']) {
			module.stats.route(path);
			await wait(40);
			html.push(root.innerHTML);
		}
		render(null, root);
		return html;
	};
	const cases = { direct: '<Layout />', nested: '<Card><Layout /></Card>' };
	for (const [name, page] of Object.entries(cases)) {
		test(name, async () => {
			const code = app(page);
			for (const options of [{ hoistComponents: true }, { hoistComponents: true, hooks: true }]) {
				const wrap = (/** @type {string} */ s) => (name == 'nested' ? `<section>${s}</section>` : s);
				const expected = ['<h1>A</h1>', '<h1>B</h1>', '<h1>A</h1>'].map(wrap);
				for (const via of ['babel', 'rolldown']) assert.deepEqual(await run(code, via, options), expected, via);
				// Untransformed, the nested case never shows B: the retry
				// re-renders the boundary with the same `Card` vnode, which Preact
				// skips. Clearing the originals up to the boundary renders it.
				if (name == 'direct') assert.deepEqual(await run(code, 'none', options), expected);
			}
		});
	}
});

test('a hoisted component suspending with no boundary', async () => {
	const code = `export const stats = {};
		function Lazy() { throw new Promise(() => {}); }
		export function App() { return <div><Lazy /></div>; }`;
	for (const via of /** @type {const} */ (['none', 'babel', 'rolldown'])) {
		const { module, code: out } = await load(code, via, { hoistComponents: true });
		if (via != 'none') assert.match(out, /\$static\(/);
		assert.throws(
			() => render(h(module.App, null), container()),
			(/** @type {any} */ e) => typeof e.then == 'function'
		);
	}
});
