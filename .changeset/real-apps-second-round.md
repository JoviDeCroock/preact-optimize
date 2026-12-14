---
'preact-optimize': patch
'babel-plugin-preact-optimize': patch
'rolldown-plugin-preact-optimize': patch
---

Fixes for issues found by running the plugins over hypothesis, uppy, instantsearch.js, posthog-js, formbricks and squoosh:

- Callbacks passed to method calls (`z.object(...).refine(v => v.value > 0)`) and anonymous default exports without JSX are no longer taken for components, so their `.value` reads and return values are no longer rewritten into computeds.
- `.value` on an object that is plainly not a signal (another property is read off it, it is an element such as `ref.current` or `e.target`, or a class instance field never assigned from a call) stays in render instead of becoming a hole. Apps without signals no longer pull in `@preact/signals` for `option.value`.
- Helper imports, hoist caches and block templates are inserted after the file's own imports, so a leading `/** @jsx h */` pragma and tools that expect imports first (SWC, babel-plugin-mockable-imports) keep working.
- Files whose `@jsx` factory isn't a module binding (`({ createElement }) => <svg />`) are neither hoisted nor compiled to blocks.
- `blocks`: a tree created in the browser and later passed to `renderToString` renders its original markup instead of empty elements, and render-to-string's unmount no longer throws on Preact 11.
- `blocks`: the runtime no longer imports `preact/package.json` with import attributes, which broke Rollup without a JSON plugin and Rollup 2 entirely.
- Reads kept only to subscribe use `valueOf()`, so terser's `pure_getters` can't drop them.
- `<Fragment>` imported from Preact is treated like `<>`, so one component prop no longer turns its whole return into a hole.
- `hooks`: a `useMemo` whose dependencies hold no converted state or signal stays a memo instead of becoming a computed that wraps its readers in holes.
- `report` counts reads in class components' `render()`.
- Server renders evaluate holes directly instead of creating a computed (and a `@preact/signals` text component) per hole, which made render-to-string with `hooks` 2–7× slower than the untransformed code.
