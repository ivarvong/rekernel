// SPDX-License-Identifier: MIT
// The scale across the page: one lane for each kind of event over virtual time, with what was done to the machine, and the moment that the reader points at.
import { type Lane, LANES, type Mark } from "./protocol.ts";

const NAMES: Record<Lane, string> = { call: "System calls", write: "Disk writes", flush: "Disk flushes", frame: "Network", fault: "Faults" };
/** Times in a list that only grows, without an object for each. */
class Times {
	#a = new Float64Array(1024); n = 0;
	push(t: number): void { if (this.n === this.#a.length) { const b = new Float64Array(2 * this.n); b.set(this.#a); this.#a = b; } this.#a[this.n++] = t; }
	/** How many are before `t`. */
	before(t: number): number { let lo = 0, hi = this.n; while (lo < hi) { const m = (lo + hi) >> 1; if (this.#a[m]! < t) lo = m + 1; else hi = m; } return lo; }
	get last(): number { return this.n ? this.#a[this.n - 1]! : 0; }
}
type Lanes = Record<Lane, Times>;
const fresh = (): Lanes => Object.fromEntries(LANES.map((l) => [l, new Times()])) as unknown as Lanes;

export class Timeline {
	t = 0; marks: Mark[] = [];
	/** The moment that the reader points at. */ at: number | null = null;
	#lanes = fresh();
	/** The run that was left by going back, and where it ended. */ #ghost: { lanes: Lanes; marks: Mark[]; t: number } | null = null;
	#network = false;
	#canvas: HTMLCanvasElement; #pick: (t: number | null) => void;
	#drawn = 0;
	constructor(canvas: HTMLCanvasElement, pick: (t: number | null) => void) {
		this.#canvas = canvas; this.#pick = pick;
		const point = (e: PointerEvent): void => { const r = canvas.getBoundingClientRect(), t = ((e.clientX - r.left - this.#left) / Math.max(1, r.width - this.#left - 8)) * this.#end; this.at = Math.max(0, Math.min(this.t, Math.round(t))); this.#pick(this.at); this.draw(); };
		canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); point(e); });
		canvas.addEventListener("pointermove", (e) => { if (e.buttons) point(e); });
		canvas.addEventListener("keydown", (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return; e.preventDefault(); this.at = Math.max(0, Math.min(this.t, Math.round((this.at ?? this.t) + (d * this.#end) / 200))); this.#pick(this.at); this.draw(); });
	}
	get #left(): number { return this.#canvas.clientWidth < 560 ? 0 : 104; }
	/** Where the scale ends. It leaves room, so that a run under way doesn't move everything all the time. */
	get #end(): number { const t = Math.max(this.t, this.#ghost?.t ?? 0, 50e6), step = 10 ** Math.floor(Math.log10(t)) / 2; return Math.ceil((t * 1.02) / step) * step; }
	reset(network: boolean): void { this.#lanes = fresh(); this.#ghost = null; this.t = 0; this.at = null; this.marks = []; this.#network = network; this.draw(); }
	/** The run stands at `t` again, and all of its events up to there will come once more. */
	back(t: number, marks: Mark[]): void { this.#ghost = { lanes: this.#lanes, marks: this.marks, t: this.t }; this.#lanes = fresh(); this.marks = [...marks]; this.t = t; this.at = null; this.draw(); }
	add(t: number, marks: Partial<Record<Lane, number[]>>): void {
		this.t = t;
		for (const l of LANES) for (const x of marks[l] ?? []) this.#lanes[l].push(x);
		if (this.#ghost && t >= this.#ghost.t) this.#ghost = null;
		if (performance.now() - this.#drawn > 60) this.draw();
	}
	/** In every lane, how many events there are up to now. */
	get counts(): Record<Lane, number> { return Object.fromEntries(LANES.map((l) => [l, this.#lanes[l].n])) as Record<Lane, number>; }
	draw(): void {
		this.#drawn = performance.now();
		const c = this.#canvas, g = c.getContext("2d"), w = c.clientWidth, dpr = Math.min(devicePixelRatio || 1, 3);
		if (!g || !w) return;
		const lanes = LANES.filter((l) => l !== "frame" || this.#network), row = 26, top = 24, h = top + lanes.length * row + 22;
		if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = `${h}px`; }
		g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
		const css = getComputedStyle(c), color = (n: string): string => css.getPropertyValue(n).trim(), ink = color("--ink"), soft = color("--soft"), hair = color("--hair"), hot = color("--hot");
		const left = this.#left, end = this.#end, x = (t: number): number => left + (t / end) * (w - left - 8), font = (n: number): void => { g.font = `${n}px ui-sans-serif, system-ui, sans-serif`; };
		// The scale: a step that leaves room for its words.
		const room = Math.max(2, Math.floor((w - left) / 90)), raw = end / room, ten = 10 ** Math.floor(Math.log10(raw)), step = ten * ([1, 2, 5, 10].find((k) => k * ten >= raw) ?? 10);
		font(12); g.textBaseline = "alphabetic";
		for (let t = 0; t <= end + 1; t += step / 5) {
			const big = Math.round(t / (step / 5)) % 5 === 0, at = Math.round(x(t)) + 0.5;
			g.strokeStyle = hair; g.beginPath(); g.moveTo(at, h - 22); g.lineTo(at, h - (big ? 14 : 18)); g.stroke();
			if (big) { g.fillStyle = soft; const s = short(t), sw = g.measureText(s).width; g.fillText(s, Math.max(left, Math.min(at - sw / 2, w - sw)), h - 2); }
		}
		const draw = (from: Lanes, a: number, b: number, alpha: number): void => {
			for (const [i, l] of lanes.entries()) {
				const y = top + i * row, times = from[l], base = y + row - 4;
				g.globalAlpha = alpha; g.fillStyle = l === "fault" ? hot : ink;
				let was = times.before(a);
				// One bar for each pixel, as high as there are events in it, on a scale of powers.
				for (let px = Math.floor(x(a)); px <= x(b) && px < w; px += 2) {
					const now = times.before(Math.min(b, ((px + 2 - left) / (w - left - 8)) * end)), n = now - was;
					if (n > 0) { const tall = l === "fault" ? row - 8 : Math.min(row - 8, 4 + 3 * Math.log2(n)); g.fillRect(px, base - tall, 1.5, tall); }
					was = now;
				}
				g.globalAlpha = 1;
			}
		};
		for (const [i, l] of lanes.entries()) {
			const y = top + (i + 1) * row - 3.5;
			g.strokeStyle = hair; g.beginPath(); g.moveTo(left, y); g.lineTo(w, y); g.stroke();
			if (left) { font(13); g.fillStyle = soft; g.fillText(NAMES[l], 0, y - 3); }
		}
		if (this.#ghost) draw(this.#ghost.lanes, this.t, this.#ghost.t, 0.22);
		draw(this.#lanes, 0, this.t + 1, 1);
		if (!left) { font(11); for (const [i, l] of lanes.entries()) { const y = top + i * row, s = NAMES[l], sw = g.measureText(s).width; g.globalAlpha = 0.85; g.fillStyle = color("--panel"); g.fillRect(0, y + 1, sw + 6, 13); g.globalAlpha = 1; g.fillStyle = soft; g.fillText(s, 2, y + 11); } }
		// What was done to it.
		let free = -1; font(12);
		const flag = (m: Mark, alpha: number): void => {
			const at = Math.round(x(m.t)) + 0.5, sw = g.measureText(m.label).width, tx = Math.min(at + 5, w - sw);
			g.globalAlpha = alpha; g.strokeStyle = g.fillStyle = m.what === "power" ? hot : ink;
			g.lineWidth = m.what === "power" ? 2 : 1; g.beginPath(); g.moveTo(at, 4); g.lineTo(at, h - 22); g.stroke(); g.lineWidth = 1;
			if (tx > free) { g.fillText(m.label, tx, 14); free = tx + sw + 8; }
			g.globalAlpha = 1;
		};
		for (const m of this.marks) flag(m, 1);
		for (const m of this.#ghost?.marks ?? []) if (m.t >= this.t) flag(m, 0.4);
		// Now, and the moment that is pointed at.
		const line = (t: number, col: string, wide: number): void => { const at = Math.round(x(t)) + 0.5; g.strokeStyle = col; g.lineWidth = wide; g.beginPath(); g.moveTo(at, top - 6); g.lineTo(at, h - 22); g.stroke(); g.lineWidth = 1; };
		line(this.t, ink, 1);
		if (this.at !== null) { line(this.at, hot, 2); const at = x(this.at); g.fillStyle = hot; g.beginPath(); g.moveTo(at - 6, h - 12); g.lineTo(at + 6, h - 12); g.lineTo(at, h - 22); g.fill(); }
	}
}
const short = (t: number): string => (t === 0 ? "0" : t < 1e6 ? `${+(t / 1e3).toPrecision(4)} µs` : t < 1e9 ? `${+(t / 1e6).toPrecision(4)} ms` : `${+(t / 1e9).toPrecision(4)} s`);
export { short };
