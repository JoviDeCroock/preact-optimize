import assert from 'node:assert/strict';
import { test } from 'node:test';
import { container, load, settle, VARIANTS } from './harness.mjs';
import { h, hydrate, render } from 'preact';
import { renderToString } from 'preact-render-to-string';

const opts = { blocks: true, hooks: true, hoistComponents: true };

test('hydrate a form without replacing the input or erasing an early edit', async () => {
	const code = `import { Component } from 'preact';
 export class App extends Component {
 state={text:''};
 render(_, {text}) {return <form><label><span>Todo</span><input value={text} onInput={e=>this.setState({text:e.target.value})}/></label><p>{text}</p></form>}
 }`;
	for (const via of VARIANTS) {
		const { module, code: output } = await load(code, via, opts);
		if (via !== 'none') assert.match(output, /\$block/);
		const root = container(),
			tree = () => h(module.App, null);
		root.innerHTML = renderToString(tree());
		const input = root.querySelector('input');
		input.focus();
		input.value = 'draft';
		hydrate(tree(), root);
		assert.equal(root.querySelector('input'), input, via);
		assert.equal(document.activeElement, input, via);
		assert.equal(input.value, 'draft', via);
		input.dispatchEvent(new Event('input'));
		await settle();
		render(tree(), root);
		assert.equal(root.querySelector('input'), input, via);
		assert.equal(root.querySelector('p').textContent, 'draft', via);
		render(null, root);
		render(tree(), root);
		if (via !== 'none') assert.ok(root.querySelector('form').__pb);
		render(null, root);
	}
});

test('hydrated pure and captured lists retain keyed server nodes', async () => {
	for (const mode of ['row.text', 'prefix + row.text']) {
		const code = `export function App({items,prefix}) {return <ul class="rows">{items.map(row=><li key={row.id}><b>{${mode}}</b></li>)}</ul>}`;
		for (const via of ['babel', 'rolldown']) {
			const { module, code: output } = await load(code, via, opts);
			assert.match(output, /\$list/);
			const root = container(),
				items = [
					{ id: 1, text: 'a' },
					{ id: 2, text: 'b' }
				];
			const tree = () => h(module.App, { items: items.slice(), prefix: '!' });
			root.innerHTML = renderToString(tree());
			const first = root.querySelector('li');
			hydrate(tree(), root);
			assert.equal(root.querySelector('li'), first);
			items.reverse();
			render(tree(), root);
			assert.equal(root.querySelector('ul').lastChild, first);
			assert.equal(root.firstChild.className, 'rows');
			render(null, root);
		}
	}
});

test('preserveEffectOrder leaves cleanup and setup to Preact', async () => {
	const code = `import {useState,useLayoutEffect,useEffect} from 'preact/hooks';
 export const trace=[];
 export function App(){
 const [n,setN]=useState(0);
 useLayoutEffect(()=>{trace.push('layout'+n);return ()=>trace.push('clean layout'+n)},[n]);
 useLayoutEffect(()=>{trace.push('other'+n);return ()=>trace.push('clean other'+n)},[n]);
 useEffect(()=>{trace.push('passive'+n);return ()=>trace.push('clean passive'+n)},[n]);
 return <button onClick={()=>setN(n+1)}>{n}</button>
 }`;
	let expected;
	for (const via of VARIANTS) {
		const { module, code: output } = await load(code, via, { ...opts, preserveEffectOrder: true });
		assert.doesNotMatch(output, /\$use(?:State|LayoutEffect|Effect)/);
		const root = container();
		render(h(module.App, null), root);
		await settle();
		root.querySelector('button').click();
		await settle();
		render(null, root);
		await settle();
		assert.ok(module.trace.includes('layout1'));
		expected ||= module.trace;
		assert.deepEqual(module.trace, expected, via);
	}
});

test('removed rows keep the same listener lifetime as plain JSX', async () => {
	const code = `export let clicks = 0;
 export function App({items}) {
  return <ul>{items.map(i => <li key={i}><button onClick={()=>clicks++}>{i}</button></li>)}</ul>;
 }`;
	let expected;
	for (const via of VARIANTS) {
		const { module, code: output } = await load(code, via, opts);
		if (via !== 'none') assert.match(output, /\$list/);
		const root = container();
		render(h(module.App, { items: [1, 2] }), root);
		const button = root.querySelector('button');
		render(h(module.App, { items: [2] }), root);
		button.click();
		expected ??= module.clicks;
		assert.equal(module.clicks, expected, via);
		render(null, root);
	}
});
