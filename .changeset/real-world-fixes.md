---
'preact-optimize': patch
'babel-plugin-preact-optimize': patch
'rolldown-plugin-preact-optimize': patch
---

Fixes for issues found by running the plugins over real apps:

- Hoisted JSX handed to a component (as `children` or another prop) or stored in a variable is no longer wrapped in a Fragment, so components that inspect it (`cloneElement`, `child.type`, `child.props`) see the element they were given. Only JSX rendered where it stands is wrapped, and never on Preact 10.
- Attributes bound to state or signals (`title={state}`) are written the way Preact writes them: `null`, `undefined` and `false` remove the attribute instead of writing `"null"`, and attribute-only names (`width`, `href`, `role`, `tabIndex`, ...) and SVG attributes are set as attributes. Elements passed as `children` and rendered again by their parent, or rendered in two places, keep updating.
- `hoistComponents`: render-to-string gets a fresh tree per render, so a hoisted tree no longer carries one request's state into the next; a hoisted component that suspends re-renders when its boundary retries (preact-iso's router on Preact 10); components that read a ref while rendering are no longer hoisted; and plain objects with a `type` key passed as children no longer crash.
- `blocks`: no crash on a handler that declares a constant; a reactive listener keeps updating after its block falls back to plain JSX; a signal change that removes a block no longer runs its slots first; numeric styles get `px` on Preact 10 and with `preact/compat`; a `style` slot no longer breaks when `preact/compat` is loaded.
- Preact 10: converted state and dependencies compare with `!==` like its hooks, blocks keep listeners on unmount, and an `<option>`'s changed value is written again.
- Rolldown: modules matched by a custom `include` are parsed as TypeScript when they are `.ts`, `.mts` or `.cts`.
