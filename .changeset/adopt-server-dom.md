---
'preact-optimize': patch
'babel-plugin-preact-optimize': patch
'rolldown-plugin-preact-optimize': patch
---

Preserve server DOM and early form edits when hydrating blocks and lists. Use Preact's element check when marking hoists. Match Preact’s listener lifetime on detached blocks and rows. Both plugins now support `preserveEffectOrder` to leave effect scheduling to Preact.
