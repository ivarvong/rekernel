// SPDX-License-Identifier: MIT
// The states of properties, as data that JSON can hold. JSON alone would turn NaN into null, -0 into 0, and one object in two places into two.

/** A state is copied for each branch, and written into snapshots. So a closure or a class can't be in it: it would be shared between branches, or lost. */
export function plain(x: unknown, what: string, seen = new Set<unknown>()): void {
	if (x === null || ["string", "number", "boolean", "bigint", "undefined"].includes(typeof x) || x instanceof Uint8Array || seen.has(x)) return;
	seen.add(x);
	const p = typeof x === "object" ? Object.getPrototypeOf(x) : undefined;
	if (Array.isArray(x)) x.forEach((y, i) => plain(y, `${what}[${i}]`, seen));
	else if (p === Object.prototype || p === null) for (const [k, y] of Object.entries(x!)) plain(y, `${what}.${k}`, seen);
	else throw new TypeError(`${what} is ${typeof x === "function" ? "a function" : typeof x === "symbol" ? "a symbol" : `a ${(x as object).constructor?.name ?? typeof x}`}, and not plain data: use objects, arrays, texts, numbers, bigints, booleans and Uint8Array`);
}

/** One value: a text, a boolean or null as it is; the place of an object in the list; or a number, a bigint or nothing as text. */
type One = string | boolean | null | { at: number } | { number: string } | { bigint: string } | { nothing: true };
/** Every object once: its keys and values, its items, or its bytes. The first one is the state. */
export type Flat = ({ keys: string[]; values: One[] } | { items: One[] } | { bytes: Uint8Array })[];

export function flat(state: unknown): Flat {
	const out: Flat = [], places = new Map<object, number>();
	const one = (x: unknown): One => {
		if (x === undefined) return { nothing: true };
		if (typeof x === "number") return { number: Object.is(x, -0) ? "-0" : String(x) };
		if (typeof x === "bigint") return { bigint: String(x) };
		if (x === null || typeof x !== "object") return x as string | boolean | null;
		let at = places.get(x);
		if (at === undefined) {
			places.set(x, (at = out.length));
			if (x instanceof Uint8Array) out.push({ bytes: x });
			else if (Array.isArray(x)) { const items: One[] = []; out.push({ items }); for (let i = 0; i < x.length; i++) items.push(one(x[i])); }
			else { const keys = Object.keys(x), values: One[] = []; out.push({ keys, values }); for (const k of keys) values.push(one((x as Record<string, unknown>)[k])); }
		}
		return { at };
	};
	one(state);
	return out;
}
export function unflat(all: Flat): unknown {
	const made = all.map((n): any => ("bytes" in n ? n.bytes : "items" in n ? [] : {}));
	const one = (x: One): unknown => (x === null || typeof x !== "object" ? x : "at" in x ? made[x.at] : "number" in x ? Number(x.number) : "bigint" in x ? BigInt(x.bigint) : undefined);
	all.forEach((n, i) => {
		if ("items" in n) for (const x of n.items) made[i].push(one(x));
		if ("keys" in n) n.keys.forEach((k, j) => Object.defineProperty(made[i], k, { value: one(n.values[j]!), writable: true, enumerable: true, configurable: true }));
	});
	return made[0];
}
