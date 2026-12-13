import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import optimize from 'rolldown-plugin-preact-optimize';
import { compile, container, load, settle } from './harness.mjs';
import { h, hydrate, options, render } from 'preact';

const plugins = ['babel', 'rolldown'];

test('auto hoisting skips small host trees, keeps larger trees and respects explicit settings', async () => {
	const small = 'export function App(){return <p>Hi <b>there</b></p>}';
	const large = 'export function App(){return <p>Hi <b>there</b><i>!</i></p>}';
	const child = 'function Child(){return <i/>} export function App(){return <p><Child/></p>}';
	for (const via of plugins) {
		assert.doesNotMatch(await compile(small, via), /\$static/);
		assert.doesNotMatch(await compile(small, via, { hoist: 'auto', blocks: true }), /\$static|\$block/);
		assert.match(await compile(small, via, { hoist: true }), /\$static/);
		assert.match(await compile(large, via), /\$static/);
		assert.doesNotMatch(await compile(large, via, { hoist: false }), /\$static/);
		assert.match(await compile(child, via, { hoistComponents: true }), /\$static/);
	}
});

test('first live attribute can be created while expanding a hydrated block root', async () => {
	const code = `import { signal } from '@preact/signals';
		export const title = signal('old');
		export function App({value}) {
			return <p data-label={title.value}><b>{value}</b>!</p>
		}`;
	for (const via of plugins) {
		const { module: m, code: out } = await load(code, via, { blocks: true });
		assert.match(out, /\$shape/);
		assert.match(out, /\$attr/);
		const root = container();
		root.innerHTML = '<p data-label="old"><b>first</b>!</p>';
		const p = root.firstChild;
		hydrate(h(m.App, { value: 'first' }), root);
		m.title.value = null;
		await settle();
		assert.equal(p.hasAttribute('data-label'), false, via);
		render(h(m.App, { value: 'second' }), root);
		m.title.value = 'new';
		await settle();
		assert.equal(root.firstChild, p);
		assert.equal(p.getAttribute('data-label'), 'new');
		render(null, root);
		m.title.value = 'later';
		await settle();
		assert.equal(p.getAttribute('data-label'), 'new');
	}
});

test('templates compiled by older plugins still discover text and listener slots', async () => {
	const { $template, $block } = await import('preact-optimize/block');
	const root = container();
	let clicks = 0;
	const t = $template(s => h('p', { title: 'old', onClick: s[0] }, h('b', null, s[1]), '!'), [0]);
	const view = value => $block([t, () => () => clicks++, value]);
	render(view('one'), root);
	root.firstChild.click();
	render(view(h('i', null, 'two')), root);
	root.firstChild.click();
	assert.equal(clicks, 2);
	assert.equal(root.innerHTML, '<p title="old"><b><i>two</i></b>!</p>');
	render(null, root);
});

test('a compiled template builds its vnode tree once per namespace', async () => {
	for (const via of plugins) {
		const { module: m, code } = await load('export function App({x}){return <div><b>{x}</b>!</div>}', via, {
			blocks: true
		});
		assert.match(code, /\$textShape/);
		const root = container();
		const prev = options.vnode;
		let probes = 0;
		options.vnode = v => {
			if (v.type === 'b') probes++;
			prev?.(v);
		};
		try {
			render(h(m.App, { x: 'one' }), root);
			render(h(m.App, { x: 'two' }), root);
			assert.equal(probes, 1, via);
			assert.equal(root.textContent, 'two!');
		} finally {
			options.vnode = prev;
			render(null, root);
		}
	}
});

// Inspect the minified production bundle. The shared Preact + signals cost is
// present in both variants, so this measures incremental helper overhead.
async function bundle(jsx, opts) {
	const code = `import { render } from 'preact';
		import { signal } from '@preact/signals';
		export const s = signal('one');
		function App(){return ${jsx}}
		render(<App/>, document.body)`;
	const build = await rolldown({
		input: 'fixture.jsx',
		plugins: [
			{
				name: 'fixture',
				resolveId: id => (id === 'fixture.jsx' ? id : null),
				load: id => (id === 'fixture.jsx' ? code : null)
			},
			opts && optimize(opts)
		],
		transform: { jsx: { runtime: 'automatic', importSource: 'preact' } },
		logLevel: 'silent'
	});
	try {
		const { output } = await build.generate({ format: 'es', minify: true });
		return output[0].code;
	} finally {
		await build.close();
	}
}

test('text bindings and blocks only ship helpers they use', async () => {
	const page = '<main><h1>Hi</h1><p>{s.value}</p></main>';
	const plain = await bundle(page, null);
	const text = await bundle(page, {});
	const blocks = await bundle(page, { blocks: true });
	const list = await bundle('<ul>{s.value.map(x=><li key={x.id}><b>{x.label}</b>!</li>)}</ul>', { blocks: true });
	const attr = await bundle('<p title={s.value}>title</p>', {});
	const bytes = code => gzipSync(code, { level: 9 }).length;
	assert.ok(bytes(blocks) - bytes(plain) < 3000);
	assert.doesNotMatch(text, /__poa|__pob|__pl\b/);
	assert.match(attr, /__poa/);
	assert.match(blocks, /__pob/);
	assert.doesNotMatch(blocks, /preactjs\/preact|devDependencies|__poa|__pa\b|__ps\b|\.gen\b/);
	assert.match(list, /\.gen\b/);
	assert.ok(bytes(text) - bytes(plain) < 200);
});
