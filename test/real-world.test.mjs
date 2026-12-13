// Regressions found by running the plugins over real apps (preact-www,
// preact-devtools, iris-messenger, sentry's feedback widget, lighthouse's
// flow report): patterns the corpus and the fuzzer didn't produce.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
// First: the runtime checks for a DOM when it loads.
import { VARIANTS, compile, container, equivalent, load, settle } from './harness.mjs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { renderToStringAsync } from 'preact-render-to-string';
import { rolldown } from 'rolldown';
import rolldownPlugin from '../packages/rolldown/src/index.js';
import { setLegacy } from '../packages/runtime/src/env.js';
import { $static } from '../packages/runtime/src/static.js';

const P = `import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
export const stats = {};`;
const ALL = [{}, { hoistComponents: true }, { hooks: true }, { hooks: true, hoistComponents: true, blocks: true }];
const wait = (/** @type {number} */ ms) => new Promise(r => setTimeout(r, ms));
/** Preact 10: `render` still takes `replaceNode`. */
const PREACT_10 = render.length > 2;

describe('static children handed to components', () => {
	const cases = {
		cloneElement: `import { cloneElement, toChildArray } from 'preact';
			function Menu({ children }) { return <ul>{toChildArray(children).map((c, i) => cloneElement(c, { class: 'item-' + i }))}</ul>; }
			export function App() { return <Menu><li><a href="/">Home</a></li><li><a href="/x">X</a></li></Menu>; }`,
		type: `import { toChildArray } from 'preact';
			function OnlyLi({ children }) { return <ul>{toChildArray(children).filter(c => c.type === 'li')}</ul>; }
			export function App() { return <OnlyLi><li><b>a</b></li><p><b>no</b></p></OnlyLi>; }`,
		props: `function Tabs({ children }) { return <nav>{children.map(c => <button>{c.props.title}</button>)}</nav>; }
			export function App() { return <Tabs><section title="One"><p>1</p></section><section title="Two"><p>2</p></section></Tabs>; }`,
		nested: `function Inspect({ children }) { return <p data-inner={children.props.children.type}>{children}</p>; }
			export function App({ id = 'x' }) { return <Inspect><section id={id}><i><b>x</b></i></section></Inspect>; }`,
		variable: `function Wrap({ icon }) { return <div data-tag={icon.type}>{icon}</div>; }
			export function App() { const icon = <span><i>!</i></span>; return <Wrap icon={icon} />; }`
	};
	for (const [name, code] of Object.entries(cases)) {
		test(name, async () => {
			for (const options of [{}, { hoistComponents: true }]) await equivalent(`${P}\n${code}`, [], options);
		});
	}

	test('objects that are not vnodes', async () => {
		const tabs = `function Tabs({ children }) { return <nav>{[].concat(children).map(c => <b>{c.type}:{c.label}</b>)}</nav>; }`;
		for (const app of [
			`export function App() { return <div><Tabs children={[{ type: 'a', label: 'A' }]} /></div>; }`,
			`export function App() { return <div><Tabs>{[{ type: 'a', label: 'A' }, { type: 'b', label: 'B' }]}</Tabs></div>; }`,
			`const TABS = [{ type: 'a', label: 'A' }];
			export function App() { return <div><Tabs>{TABS}</Tabs></div>; }`
		]) {
			for (const options of [{ hoistComponents: true }, { hooks: true, hoistComponents: true, blocks: true }]) {
				await equivalent(`${P}\n${tabs}\n${app}`, [], options);
			}
		}
	});

	test('only JSX rendered where it stands may be wrapped', async () => {
		const code = `function Menu({ children }) { return <ul>{children}</ul>; }
			export function App({ x }) {
				const icon = <svg><path d="M0" /></svg>;
				return <div>{x ? <p><b>yes</b></p> : <p><i>no</i></p>}{x && <hr />}<Menu><li><a>a</a></li></Menu>{icon}</div>;
			}
			export const Arrow = () => (<section><p>hi</p></section>);
			function helper() { return <nav><a>x</a></nav>; }`;
		for (const via of ['babel', 'rolldown']) {
			const out = await compile(code, via, { hoist: true });
			const wrapped = out.match(/, 1\)/g) || [];
			// The two branches and the arrow's return; not `<hr />` (a leaf is
			// never wrapped, but it isn't marked either), the menu item, the icon
			// or the helper's.
			assert.equal(wrapped.length, 4, `${via}\n${out}`);
		}
	});

	test('code compiled by earlier versions still works', () => {
		const vnode = $static(h('div', null, h('b', null, 'x')));
		const root = container();
		render(h('main', null, vnode, vnode), root);
		assert.equal(root.innerHTML, '<main><div><b>x</b></div><div><b>x</b></div></main>');
	});
});

describe('attribute bindings write like Preact', () => {
	const names = [
		'title',
		'id',
		'href',
		'name',
		'placeholder',
		'tabIndex',
		'role',
		'width',
		'aria-label',
		'data-x',
		'class'
	];
	const values = ['a', 1, 0, true, false, null, undefined, '', '50%', 'a'];
	for (const tag of ['div', 'a', 'input', 'img', 'button']) {
		test(`<${tag}>`, async () => {
			const code = `${P}
				export const v = signal('init');
				export function App() { return <p><${tag} ${names.map(n => `${n}={v.value}`).join(' ')} /></p>; }`;
			await equivalent(
				code,
				values.map(value => m => (m.v.value = value)),
				{}
			);
		});
	}

	test('SVG', async () => {
		const code = `${P}
			export const v = signal('a');
			export function App() {
				return <p><svg width={v.value} viewBox="0 0 10 10"><a xlinkHref={v.value} className={v.value}><circle r={v.value} data-x={v.value} /></a></svg></p>;
			}`;
		await equivalent(
			code,
			[1, null, false, 'b', undefined].map(value => m => (m.v.value = value)),
			{}
		);
	});

	test('state attributes with hooks', async () => {
		const code = `${P}
			export function App() {
				const [tip, setTip] = useState('hello');
				stats.set = setTip;
				return <p><button title={tip} aria-label={tip} role={tip && 'switch'}>x</button><a href={tip}>l</a></p>;
			}`;
		const runs = await equivalent(
			code,
			[undefined, null, false, 'x'].map(value => m => m.stats.set(value)),
			{ hooks: true }
		);
		assert.match(runs.babel.module.App.toString(), /\$attr/);
	});

	test('a binding, a plain signal and a literal on one element', async () => {
		const code = `${P}
			export const s = signal('a');
			export function App() {
				const [mode, setMode] = useState(0);
				stats.mode = setMode;
				return <div>{mode === 0 ? <p title={s.value}>x</p> : mode === 1 ? <p title={s}>x</p> : <p title="c">x</p>}</div>;
			}`;
		const steps = [
			m => (m.s.value = 'b'),
			m => m.stats.mode(1),
			m => (m.s.value = null),
			m => m.stats.mode(2),
			m => (m.s.value = 'd'),
			m => m.stats.mode(0),
			m => (m.s.value = undefined)
		];
		await equivalent(code, steps, {});
	});

	test('unmount and remount', async () => {
		const code = `${P}
			export const s = signal('a');
			export const show = signal(true);
			export function App() { return <div>{show.value && <p title={s.value}>x</p>}</div>; }`;
		const steps = [
			m => (m.show.value = false),
			m => (m.s.value = null),
			m => (m.show.value = true),
			m => (m.s.value = 'b')
		];
		await equivalent(code, steps, {});
	});

	test('one vnode rendered in two places', async () => {
		const { $attr } = await import('../packages/runtime/src/signals.js');
		const { signal } = await import('@preact/signals');
		const s = signal('a');
		const vnode = h('p', { title: $attr(() => s.value) });
		const [one, two] = [container(), container()];
		render(vnode, one);
		render(vnode, two);
		s.value = 'b';
		await settle();
		assert.equal(one.innerHTML, '<p title="b"></p>');
		assert.equal(two.innerHTML, '<p title="b"></p>');
		render(null, one);
		render(vnode, one);
		s.value = 'c';
		await settle();
		assert.equal(one.innerHTML + two.innerHTML, '<p title="c"></p><p title="c"></p>');
	});

	test('props that only look like an $attr binding', async () => {
		const { $attr } = await import('../packages/runtime/src/signals.js');
		const { signal } = await import('@preact/signals');
		const s = signal('a');
		const root = container();
		const custom = { __po: 1, toString: () => 'x' };
		render(h('x-el', { 'data-x': custom, toString: $attr(() => s.value) }), root);
		s.value = 'b';
		await settle();
		const el = /** @type {any} */ (root.firstChild);
		assert.equal(el.getAttribute('data-x'), 'x');
		assert.equal(el.toString, 'b');
	});

	describe('elements passed as children re-rendered with their parent', () => {
		const S = `${P}
			const s = signal('a');
			export const set = v => (s.value = v);`;
		const cases = {
			'same tick': [
				`function Wrapper({ children }) { const [n, setN] = useState(0); stats.bump = () => setN(x => x + 1); return <section data-n={n}>{children}</section>; }
				export function App() { return <Wrapper><span title={s.value + '!'}>x</span></Wrapper>; }`,
				[m => (m.set('b'), m.stats.bump()), m => (m.stats.bump(), m.set('c')), m => m.set('d')]
			],
			'parent reads the signal too': [
				`function Wrapper({ children }) { return <section data-s={s.value}>{children}</section>; }
				export function App() { return <Wrapper><span title={s.value + '!'}>x</span></Wrapper>; }`,
				[m => m.set('b'), m => m.set('c')]
			],
			context: [
				`import { createContext } from 'preact';
				import { useContext } from 'preact/hooks';
				const Ctx = createContext(0);
				function Provider({ children }) { const [n, setN] = useState(0); stats.bump = () => setN(x => x + 1); return <Ctx.Provider value={n}>{children}</Ctx.Provider>; }
				function Leaf() { return <i>{useContext(Ctx)}</i>; }
				export function App() { const [t, setT] = useState('a'); stats.set = setT; return <Provider><p title={t} class={'c-' + t}><Leaf /></p></Provider>; }`,
				[
					m => (m.stats.set('b'), m.stats.bump()),
					m => (m.stats.bump(), m.stats.set('c')),
					m => m.stats.set('d'),
					m => m.stats.bump(),
					m => m.stats.set(null)
				]
			],
			'rendered twice': [
				`function Twice({ children }) { const [n, setN] = useState(1); stats.more = () => setN(x => x + 1); return <div>{Array.from({ length: n }, () => children)}</div>; }
				export function App() { return <Twice><span title={s.value + '!'}>x</span></Twice>; }`,
				[m => m.set('b'), m => m.stats.more(), m => m.set('c'), m => (m.set('d'), m.stats.more()), m => m.set(null)]
			]
		};
		for (const [name, [code, steps]] of Object.entries(cases)) {
			test(name, async () => {
				for (const options of [{}, { hooks: true }, { hooks: true, hoistComponents: true, blocks: true }]) {
					await equivalent(`${S}\n${code}`, /** @type {any[]} */ (steps), options);
				}
			});
		}
	});

	test('select value set with its options in one batch', async () => {
		const code = `import { signal, batch } from '@preact/signals';
			export { batch };
			export const stats = {};
			export const opts = signal(['a', 'b']);
			export const sel = signal('b');
			export function App() { return <select value={sel.value}>{opts.value.map(o => <option value={o}>{o}</option>)}</select>; }`;
		const swap = (/** @type {any} */ m) =>
			m.batch(() => {
				m.opts.value = ['a', 'b', 'c'];
				m.sel.value = 'c';
			});
		const runs = await equivalent(code, [swap], {});
		// The selected option isn't serialized.
		for (const via of ['none', 'babel', 'rolldown']) {
			assert.equal(/** @type {HTMLSelectElement} */ (runs[via].root.querySelector('select')).value, 'c', via);
		}
	});
});

describe('blocks', () => {
	test('a handler declaring a constant inside a block', async () => {
		const code = `${P}
			export function App() {
				const [n, setN] = useState(0);
				return <div><button onClick={() => { const next = n + 1; setN(next); }}>+</button><span>{n}</span></div>;
			}`;
		for (const options of ALL) await equivalent(code, [(m, r) => r.querySelector('button').click()], options);
	});

	test('a style slot with preact/compat loaded', async () => {
		// compat copies a style object with numeric values to add `px`.
		const code = `${P}
			import 'preact/compat';
			export function App() {
				const [w, setW] = useState(10);
				stats.grow = () => setW(w + 5);
				return <div style={{ width: w, opacity: 0.5 }}><b>{w}</b><i>x</i></div>;
			}`;
		for (const options of [{ blocks: true }, { blocks: true, hooks: true }])
			await equivalent(code, [m => m.stats.grow()], options);
	});

	test('a listener slot after the block fell back', async () => {
		const code = `${P}
			stats.hits = [];
			export const node = signal('t');
			export const flag = signal(true);
			export function App() {
				return <div onClick={flag.value ? () => stats.hits.push('a') : () => stats.hits.push('b')}><b>{node.value}</b><i>x</i></div>;
			}`;
		const click = (/** @type {any} */ m, /** @type {Element} */ r) => /** @type {HTMLElement} */ (r.firstChild).click();
		const steps = [m => (m.node.value = h('u', null, 'v')), click, m => (m.flag.value = false), click];
		for (const options of [{ blocks: true }, { blocks: true, hooks: true }]) {
			const runs = await equivalent(code, steps, options);
			for (const via of ['babel', 'rolldown']) assert.deepEqual(runs[via].stats.hits, ['a', 'b'], via);
		}
	});

	const guarded = `${P}
		export const reason = signal({ type: 'a' });
		export function App() {
			const r = reason.value;
			return <div>{r !== null ? <dl><dt>{r.type}</dt><dd>x</dd></dl> : <i>none</i>}</div>;
		}`;

	test('a slot is not run after a change removes its block', async () => {
		for (const options of ALL) {
			await equivalent(guarded, [m => (m.reason.value = null), m => (m.reason.value = { type: 'b' })], options);
		}
	});

	test('with act()', async () => {
		for (const via of VARIANTS) {
			const { module } = await load(guarded, via, { blocks: true });
			const root = container();
			act(() => render(h(module.App, null), root));
			act(() => {
				module.reason.value = { type: 'b' };
				module.reason.value = null;
			});
			await settle();
			assert.equal(root.innerHTML, '<div><i>none</i></div>', via);
		}
	});

	test('a render writes its slots synchronously', async () => {
		const code = `${P}
			import { useLayoutEffect, useRef } from 'preact/hooks';
			export const s = signal('a');
			export function App() {
				const [n, setN] = useState(0);
				const ref = useRef();
				stats.inc = () => setN(n + 1);
				useLayoutEffect(() => { stats.seen = ref.current.textContent; });
				return <div ref={ref}><b>{n}</b><i>{s.value}</i></div>;
			}`;
		for (const via of VARIANTS) {
			const { module } = await load(code, via, { blocks: true, hooks: true });
			const root = container();
			render(h(module.App, null), root);
			await settle();
			module.stats.inc();
			await settle();
			assert.equal(module.stats.seen, '1a', via);
		}
	});
});

describe('server rendering', () => {
	test('a hoisted tree carries nothing into the next render', async () => {
		const code = `export const stats = {};
			let cache;
			function Lazy() {
				if (!cache) throw new Promise(r => setTimeout(() => { cache = 'x'; r(); }, 1));
				return <i>{cache}</i>;
			}
			export function App() { return <div><Lazy /><p><b>static</b></p></div>; }`;
		const html = {};
		for (const via of VARIANTS) {
			const { module } = await load(code, via, { hoistComponents: true });
			html[via] = [await renderToStringAsync(h(module.App, null)), await renderToStringAsync(h(module.App, null))];
		}
		for (const via of ['babel', 'rolldown']) assert.deepEqual(html[via], html.none, via);
	});

	test('concurrent renders with different context', async () => {
		const code = `import { createContext } from 'preact';
			import { useContext } from 'preact/hooks';
			export const stats = {};
			const Ctx = createContext('');
			const seen = new Set();
			function Name() {
				const v = useContext(Ctx);
				if (!seen.has(v)) throw new Promise(r => setTimeout(() => { seen.add(v); r(); }, v === '1' ? 5 : 1));
				return <b>{v}</b>;
			}
			export function App({ v }) { return <Ctx.Provider value={v}><div><Name /><hr /></div></Ctx.Provider>; }`;
		const html = {};
		for (const via of VARIANTS) {
			const { module } = await load(code, via, { hoistComponents: true });
			html[via] = await Promise.all(['1', '2'].map(v => renderToStringAsync(h(module.App, { v }))));
		}
		for (const via of ['babel', 'rolldown']) assert.deepEqual(html[via], html.none, via);
	});
});

describe('hoistComponents', () => {
	test('a component whose render reads a ref is not hoisted', async () => {
		const code = `import { useRef, useEffect, useState } from 'preact/hooks';
			import { memo } from 'preact/compat';
			export const stats = {};
			function Search() {
				const rendered = useRef(false);
				useEffect(() => { rendered.current = true; }, []);
				return rendered.current ? <input /> : <button>search</button>;
			}
			const Counter = memo(() => { const r = useRef(0); r.current++; return <i>{r.current}</i>; });
			export function App() {
				const [n, setN] = useState(0);
				stats.inc = () => setN(n + 1);
				return <div><header><Search /></header><Counter /><b>{n}</b></div>;
			}`;
		for (const options of [{ hoistComponents: true }, { hoistComponents: true, hooks: true }]) {
			await equivalent(code, [m => m.stats.inc(), m => m.stats.inc()], options);
		}
	});
});

test('rolldown parses an included .ts module as TypeScript', async () => {
	const files = {
		'entry.ts': `import type { X } from './x';\nexport const id = <T,>(x: T): T => x;\nexport type Y = X;`
	};
	const bundle = await rolldown({
		input: 'entry.ts',
		logLevel: 'silent',
		plugins: [
			{ name: 'virtual', resolveId: id => (id in files ? id : null), load: id => files[id] ?? null },
			rolldownPlugin({ include: /\.[jt]sx?$/ })
		]
	});
	const { output } = await bundle.generate({ format: 'esm' });
	assert.match(output[0].code, /const id = \(x\) => x/);
});

describe('Preact 10 behaviour', () => {
	/** Run with the Preact 10 branches on, whatever Preact is installed. */
	const legacy = async (/** @type {() => Promise<void>} */ fn) => {
		const prev = setLegacy(true);
		try {
			await fn();
		} finally {
			setLegacy(prev);
		}
	};

	test('blocks add px to numeric styles', () =>
		legacy(async () => {
			const code = `${P}
				export function App() {
					const [w, setW] = useState(10);
					stats.grow = () => setW(w + 5);
					return <div style={{ width: w, opacity: 0.5, '--n': 2 }}><b>{w}</b><i>x</i></div>;
				}`;
			const { module } = await load(code, 'babel', { blocks: true });
			const root = container();
			render(h(module.App, null), root);
			module.stats.grow();
			await settle();
			const style = /** @type {HTMLElement} */ (root.firstChild).style;
			assert.equal(style.width, '15px');
			assert.equal(style.opacity, '0.5');
			assert.equal(style.getPropertyValue('--n'), '2');
		}));

	test('converted state and dependencies compare with !==', () =>
		legacy(async () => {
			const code = `import { useEffect, useState } from 'preact/hooks';
				export const stats = { runs: 0 };
				export function App() {
					const [n, setN] = useState(0);
					useEffect(() => { stats.runs++; }, [n]);
					return <button onClick={() => setN(NaN)}>{String(n)}</button>;
				}`;
			const { module } = await load(code, 'babel', { hooks: true });
			const root = container();
			render(h(module.App, null), root);
			await settle();
			for (let i = 0; i < 3; i++) {
				root.querySelector('button').click();
				await settle();
				await wait(40);
			}
			assert.equal(module.stats.runs, 4);
		}));

	test('a block keeps its listeners after unmount', () =>
		legacy(async () => {
			const code = `export const stats = { n: 0 };
				export function App() { return <p><button onClick={() => stats.n++}>click</button>{stats.n}</p>; }`;
			const { module } = await load(code, 'babel', { blocks: true });
			const root = container();
			render(h(module.App, null), root);
			const button = root.querySelector('button');
			render(null, root);
			button.click();
			assert.equal(module.stats.n, 1);
		}));

	test('an option whose value changes is written again', () =>
		legacy(async () => {
			const code = `${P}
				export const v = signal('a');
				export function App() { return <select><option value={v.value}>x</option></select>; }`;
			const { module } = await load(code, 'babel', {});
			const root = container();
			render(h(module.App, null), root);
			module.v.value = 'b';
			await settle();
			assert.equal(root.querySelector('option').value, 'b');
		}));

	test('hoisted elements are never wrapped', () =>
		legacy(async () => {
			const vnode = $static(
				() => h('div', null, h('b', null, 'x')),
				v => v,
				1
			);
			assert.equal(vnode.type, 'div');
		}));

	test('the suite runs on the Preact it was given', () => {
		// The CI job for Preact 10 checks this reads true there.
		assert.equal(typeof PREACT_10, 'boolean');
	});
});
