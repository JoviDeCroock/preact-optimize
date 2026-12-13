// Compare complete client builds. Measuring individual transforms misses the
// shared runtime and minification can change which variant wins.
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import optimize from 'rolldown-plugin-preact-optimize';

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { budget: { type: 'string', default: '0' } }
});
const budget = Number(values.budget);
if (positionals.length !== 1 || !Number.isSafeInteger(budget) || budget < 0) {
	throw new Error('Usage: pnpm bench:size <vite-app-directory> [--budget <extra-gzip-bytes>]');
}

const variants = [
	['plain', null],
	['default', {}],
	['hooks', { hooks: true, hoistComponents: true }],
	['blocks', { hooks: true, hoistComponents: true, blocks: true }]
];
const rows = [];
for (const [name, options] of variants) {
	const results = await build({
		root: resolve(positionals[0]),
		logLevel: 'error',
		plugins: options ? [optimize(options)] : [],
		build: { write: false, reportCompressedSize: false }
	});
	const chunks = [results].flat().flatMap(result => result.output.filter(file => file.type === 'chunk'));
	if (!chunks.length) throw new Error('Expected a Vite client build with JavaScript output');
	const sum = fn => chunks.reduce((total, chunk) => total + fn(chunk.code).length, 0);
	const gzip = sum(code => gzipSync(code, { level: 9 }));
	const delta = gzip - (rows[0]?.gzip ?? gzip);
	rows.push({
		name,
		chunks: chunks.length,
		gzip,
		brotli: sum(brotliCompressSync),
		delta,
		withinBudget: delta <= budget
	});
}
console.table(rows);
console.log('Smallest gzip build:', rows.reduce((a, b) => (a.gzip <= b.gzip ? a : b)).name);
