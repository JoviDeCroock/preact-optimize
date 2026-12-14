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

// Second round: hypothesis, uppy, instantsearch.js, posthog-js, formbricks and
// squoosh.
describe('second round of real apps', () => {
	test('validation callbacks and plain helpers keep their values', async () => {
		const code = `const z = { object: () => ({ refine: fn => fn, transform: fn => fn }) };
			export const positive = z.object().refine(v => { const ok = v.value > 0; return ok; });
			export const big = z.object().transform(v => v.value);
			export default function (input) { const doubled = input.value * 2; return doubled; }`;
		for (const via of VARIANTS) {
			const { module, code: out } = await load(code, via, { hooks: true });
			assert.doesNotMatch(out, /preact-optimize/, via);
			assert.equal(module.positive({ value: -1 }), false, via);
			assert.equal(module.big({ value: 10n }), 10n, via);
			assert.equal(module.default({ value: 21 }), 42, via);
		}
	});

	test('plain value fields neither bind nor pull in signals', async () => {
		const code = `import { useState } from 'preact/hooks';
			export const stats = {};
			const OPTIONS = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
			export function App() {
				const [selected, setSelected] = useState(OPTIONS[0]);
				return (
					<div>
						<select onChange={e => setSelected(OPTIONS.find(o => o.value === e.currentTarget.value))}>
							{OPTIONS.map(o => <option key={o.value} value={o.value} selected={o.value === selected.value}>{o.label}</option>)}
						</select>
						<p>{selected.value}: {selected.label}</p>
					</div>
				);
			}`;
		for (const via of ['babel', 'rolldown']) {
			assert.doesNotMatch(await compile(code, via, {}), /preact-optimize\/signals/, via);
		}
		const pick = (/** @type {any} */ m, /** @type {HTMLElement} */ root) => {
			const select = /** @type {HTMLSelectElement} */ (root.querySelector('select'));
			select.value = 'b';
			select.dispatchEvent(new window.Event('change', { bubbles: true }));
		};
		for (const options of ALL) await equivalent(code, [pick], options);
	});

	test('a value field nothing rules out binds nothing and renders as is', async () => {
		const code = `export const stats = {};
			function Field({ field }) { return <label title={field.value}>{field.value}</label>; }
			export function App() { return <Field field={{ value: 'x' }} />; }`;
		for (const via of ['babel', 'rolldown']) assert.match(await compile(code, via, {}), /\$attr/, via);
		for (const options of ALL) await equivalent(code, [], options);
	});

	test('helpers go after the imports and below a leading pragma', async () => {
		const { transformAsync } = await import('@babel/core');
		const babelPlugin = (await import('../packages/babel/src/index.js')).default;
		const withImports = `/** @jsx h */
import { h } from 'preact';
import { a } from './a';
export function Icon() { return <svg><g><path d={a} /></g><g><path d="M0" /></g></svg>; }`;
		const withoutImports = `/** @jsx h */
const h = globalThis.h;
export function Icon() { return <svg><g><path d="M0" /></g><g><path d="M1" /></g></svg>; }`;
		const babel = async (/** @type {string} */ code) =>
			(
				await transformAsync(code, {
					filename: 'x.jsx',
					babelrc: false,
					configFile: false,
					parserOpts: { plugins: ['jsx'] },
					plugins: [[babelPlugin, { hoist: true }]]
				})
			).code;
		const viaRolldown = async (/** @type {string} */ code) => {
			let out = '';
			const bundle = await rolldown({
				input: 'x.jsx',
				external: id => id !== 'x.jsx',
				logLevel: 'silent',
				plugins: [
					{
						name: 'virtual',
						resolveId: id => (id === 'x.jsx' ? id : null),
						load: id => (id === 'x.jsx' ? code : null)
					},
					rolldownPlugin({ hoist: true }),
					{ name: 'spy', transform: (c, id) => void (id === 'x.jsx' && (out = c)) }
				]
			});
			await bundle.generate({ format: 'esm' });
			return out;
		};
		for (const run of [babel, viaRolldown]) {
			const out = await run(withImports);
			assert.match(out, /^\/\*\* @jsx h \*\/\s*import \{ h \} from 'preact';\s*import \{ a \} from '\.\/a';/, out);
			assert.ok(out.indexOf('preact-optimize/static') > out.indexOf("'./a'"), out);
			assert.ok(/var _h/.test(out) && out.indexOf('var _h') > out.indexOf('preact-optimize/static'), out);
			assert.match(await run(withoutImports), /^\/\*\* @jsx h \*\//);
		}
	});

	test('a tree made before render-to-string renders from its JSX', async () => {
		const { renderToString } = await import('preact-render-to-string');
		const code = `export const stats = {};
			export function make(items) {
				return (
					<section>
						<h1 class="title">Export</h1>
						<table>{items.map(i => <tr key={i.id}><td class="name">{i.name}</td><td>{i.count}</td></tr>)}</table>
						<p class="note">{items.length} rows</p>
					</section>
				);
			}
			export function App() { return make([{ id: 1, name: 'a', count: 2 }]); }`;
		const items = [
			{ id: 1, name: 'a', count: 2 },
			{ id: 2, name: 'b', count: 0 }
		];
		const out = {};
		for (const via of VARIANTS) {
			const { module, code: compiled } = await load(code, via, { hooks: true, blocks: true });
			if (via !== 'none') assert.match(compiled, /\$list|\$block/, via);
			// Built in a browser, serialized later (an HTML export).
			const vnode = module.make(items);
			out[via] = renderToString(vnode);
			// And the client still renders blocks afterwards.
			const root = container();
			render(h(module.App, null), root);
			await settle();
			out[via] += root.innerHTML;
			render(null, root);
		}
		assert.match(out.none, /<td class="name">b<\/td>/);
		assert.equal(out.babel, out.none);
		assert.equal(out.rolldown, out.none);
	});

	test('server renders run holes as plain expressions', async () => {
		const { renderToString } = await import('preact-render-to-string');
		const { options } = await import('preact');
		const code = `import { signal } from '@preact/signals';
			import { useState } from 'preact/hooks';
			const count = signal(2);
			export function App() {
				const [n] = useState(3);
				const doubled = count.value * 2;
				return <p title={count.value + 'x'}>{count.value} {doubled} {n}<b>{doubled > 2 ? <i>big</i> : null}</b></p>;
			}`;
		const out = {};
		for (const via of VARIANTS) {
			const { module, code: compiled } = await load(code, via, { hooks: true });
			if (via !== 'none') assert.match(compiled, /\$attr\(/, via);
			if (via !== 'none') assert.match(compiled, /\$derive\(/, via);
			const prev = options.__b;
			let components = 0;
			options.__b = vnode => {
				if (typeof vnode.type == 'function') components++;
				prev?.(vnode);
			};
			try {
				out[via] = [renderToString(h(module.App, null)), components];
			} finally {
				options.__b = prev;
			}
		}
		// No computed per hole, so no extra component rendering it.
		assert.deepEqual(out.none, ['<p title="2x">2 4 3<b><i>big</i></b></p>', 1]);
		assert.deepEqual(out.babel, out.none);
		assert.deepEqual(out.rolldown, out.none);
	});

	test('runtime modules survive pure-getter minification and plain bundlers', async () => {
		const { parseSync } = await import('@babel/core');
		const { readdirSync, readFileSync } = await import('node:fs');
		const dir = new URL('../packages/runtime/src/', import.meta.url);
		for (const file of readdirSync(dir).filter(f => f.endsWith('.js'))) {
			const code = readFileSync(new URL(file, dir), 'utf8');
			const ast = parseSync(code, { filename: file, babelrc: false, configFile: false });
			const walk = (/** @type {any} */ node) => {
				if (!node || typeof node.type != 'string') return;
				// A read kept only to subscribe is dropped by `pure_getters`.
				if (node.type === 'ExpressionStatement' && node.expression.type === 'MemberExpression') {
					assert.fail(`${file}:${node.loc.start.line} reads a property for its side effect`);
				}
				// Import attributes need a JSON plugin, and Rollup 2 can't parse them.
				if (node.type === 'ImportDeclaration' && (node.attributes || []).length) {
					assert.fail(`${file}:${node.loc.start.line} imports with attributes`);
				}
				for (const key of Object.keys(node)) {
					const value = node[key];
					if (key !== 'loc' && value && typeof value == 'object') {
						for (const child of Array.isArray(value) ? value : [value]) walk(child);
					}
				}
			};
			walk(ast.program);
		}
	});
});
