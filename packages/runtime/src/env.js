import { render } from 'preact';

/**
 * Whether this is Preact 10, whose behaviour some helpers have to match
 * instead of 11's: `render`'s third `replaceNode` parameter was removed in 11,
 * and a parameter count survives minification.
 */
export let LEGACY = render.length > 2;

/**
 * Tests only (this module is not exported): exercise Preact 10's branches on
 * Preact 11. Returns the previous value.
 * @param {boolean} value
 */
export function setLegacy(value) {
	const prev = LEGACY;
	LEGACY = value;
	return prev;
}
