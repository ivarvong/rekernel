// SPDX-License-Identifier: MIT
/** Virtual time: a number of nanoseconds, or a text such as "5ms". */
export type Time = number | `${number}${"ns" | "us" | "ms" | "s" | "min" | "h"}`;
const UNIT = { ns: 1, us: 1e3, ms: 1e6, s: 1e9, min: 60e9, h: 3600e9 } as const;

/** A time in nanoseconds: `ns("1.5ms")` is 1500000. */
export function ns(t: Time): number {
	const m = typeof t === "string" ? /^(\d+(?:\.\d+)?)(ns|us|ms|s|min|h)$/.exec(t) : null;
	const n = typeof t === "number" ? t : m ? Math.round(Number(m[1]) * UNIT[m[2] as keyof typeof UNIT]) : NaN;
	if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`not a time: ${JSON.stringify(t)}. Write nanoseconds as a whole number, or a text such as "250us", "5ms" or "1.5s"`);
	return n;
}
/** A time for people: `show(1500000)` is "1.500000 ms". */
export const show = (t: number): string => (t < 1e3 ? `${t} ns` : t < 1e6 ? `${(t / 1e3).toFixed(3)} us` : t < 1e9 ? `${(t / 1e6).toFixed(6)} ms` : `${(t / 1e9).toFixed(9)} s`);

/** A probability as parts per million, which is what the machine counts in. */
export function ppm(p: number | undefined, what: string): number {
	if (p === undefined) return 0;
	if (!(p >= 0 && p <= 1)) throw new RangeError(`${what} is a probability from 0 to 1, not ${p}`);
	if (p > 0 && p < 1e-6) throw new RangeError(`${what} is counted in parts per million: ${p} would be never`);
	return Math.round(p * 1e6);
}
