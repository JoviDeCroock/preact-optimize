/** A hoisted JSX tree: created once on the client, fresh on every server render. */
export declare function $static<T>(make: () => T, set: (vnode: T) => T, wrap?: number): T;
/** Code compiled by earlier versions. */
export declare function $static<T>(vnode: T): T;
