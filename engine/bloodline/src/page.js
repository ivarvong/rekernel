// SPDX-License-Identifier: MIT
// The page of view.ts. Plain JavaScript for a browser. (No text of a program's goes into HTML: textContent and fillText only.)
"use strict";
const D = JSON.parse(document.getElementById("data").textContent), $ = (id) => document.getElementById(id), css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const num = (n) => Math.round(n).toLocaleString("en-US"), size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MiB` : n >= 10240 ? `${(n / 1024).toFixed(1)} KiB` : `${num(n)} bytes`), time = (t) => (t >= 1e9 ? `${(t / 1e9).toFixed(6)} s` : `${(t / 1e6).toFixed(6)} ms`), pct = (x) => `${(100 * x).toFixed(1)}%`;
let R, a, b, mode, root = null, paths, flame = [], find = "";
const FONT = "12px system-ui, sans-serif";

// Whose code: the program and its packages, the standard library, or what is under it.
const kind = (fn) => (/^(std\.rt\.|\[)/.test(fn) || !fn.includes(".") ? 2 : fn.startsWith("std.") ? 1 : 0);
const colors = () => [css("--series-1"), css("--series-3"), css("--quiet")];

function choose(i) {
	R = D.runs[i]; root = null; a = 0; b = Math.max(1, R.to - R.from); paths = [];
	const modes = [...(R.samples.t.length ? [["cpu", "Processor"]] : []), ...(R.blocks ? [["allocated", "Memory allocated"], ["held", "Memory held at the end"], ["grown", "Memory grown"]] : [])];
	if (!modes.some((m) => m[0] === mode)) mode = modes[0]?.[0];
	$("modes").replaceChildren(...modes.map(([m, label]) => { const x = document.createElement("button"); x.textContent = label; x.dataset.m = m; x.onclick = () => { mode = m; root = null; draw(); }; return x; }));
	if (R.blocks) { // bytes held, at every change
		const e = []; const { born, died, size } = R.blocks;
		for (let i = 0; i < born.length; i++) { e.push([born[i], 1, size[i]]); if (died[i] >= 0) e.push([died[i], 0, -size[i]]); }
		e.sort((x, y) => x[0] - y[0] || x[1] - y[1]); let h = 0; R.curve = e.map((x) => [x[0], (h += x[2])]); R.top = R.curve.reduce((m, x) => Math.max(m, x[1]), 1);
	}
	draw();
}
/** A stack's functions, the outermost first. */
const path = (id) => { if (paths[id]) return paths[id]; const p = id ? [...path(R.parent[id]), ...R.places[id].toReversed()] : []; return (paths[id] = p); };
function weights() {
	const w = new Map(), add = (s, n) => w.set(s, (w.get(s) ?? 0) + n);
	if (mode === "cpu") { const { t, s } = R.samples; for (let i = 0; i < t.length; i++) if (t[i] >= a && t[i] < b) add(s[i], D.every ?? 1); }
	else if (R.blocks) { const { born, died, size, stack } = R.blocks; for (let i = 0; i < born.length; i++) if (mode === "allocated" ? born[i] >= a && born[i] <= b : born[i] <= b && (died[i] < 0 || died[i] > b) && (mode === "held" || born[i] > a)) add(stack[i], size[i]); }
	return w;
}
const says = () => ({ cpu: "Instructions of the program, by the functions that they were in. Wide is much. It counts instructions, not time.", allocated: "Bytes that were asked for in this part, freed since or not.", held: "Bytes that the program holds at the end of this part, of those that it asked for since the look began.", grown: "Bytes that were asked for in this part and are still held at its end." })[mode] ?? "";

function fit(c, h) { const w = c.clientWidth, d = devicePixelRatio || 1; c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.height = `${h}px`; const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); g.font = FONT; g.textBaseline = "middle"; g.clearRect(0, 0, w, h); return [g, w]; }
const cut = (g, s, w) => { if (g.measureText(s).width <= w) return s; let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(`${s.slice(0, m)}…`).width <= w) lo = m; else hi = m - 1; } return lo > 2 ? `${s.slice(0, lo)}…` : ""; };

// ---- the timeline ----------------------------------------------------------------------------------------------------------------------

const LEFT = 118; let lanes = [], drag = null, hover = null;
function timeline() {
	const deep = Math.min(8, R.spans.reduce((m, s) => Math.max(m, s[3] + 1), 0));
	lanes = [["Processor", 26, "slices"], ...(deep ? [["Functions", 15 * deep + 4, "spans"]] : []), ...(R.calls.length ? [["System calls", 20, "calls"]] : []), ...(R.blocks ? [["Memory held", 84, "heap"]] : []), ...(R.output.length ? [["Printed", 18, "output"]] : [])];
	const H = lanes.reduce((h, l) => h + l[1] + 12, 24), [g, W] = fit($("time"), H), w = W - LEFT - 8, x = (t) => LEFT + ((t - a) / (b - a)) * w, ink = css("--text-secondary"), [blue, aqua, quiet] = colors(), surface = css("--surface-1");
	let y = 20;
	g.fillStyle = ink; g.textAlign = "center";
	for (let i = 0; i <= 5; i++) { const t = a + ((b - a) * i) / 5; g.textAlign = i ? (i === 5 ? "right" : "center") : "left"; g.fillText(time(R.from + t), x(t), 8); g.fillStyle = css("--line"); g.fillRect(x(t), 18, 1, H); g.fillStyle = ink; }
	g.textAlign = "left";
	const bars = (list, y, h, color, last = {}) => { for (const s of list) { if (s[1] < a || s[0] > b) continue; const p = Math.max(LEFT, x(s[0])), q = Math.min(LEFT + w, x(s[1])), row = y(s); if (q < (last[row] ?? 0) + 0.4) continue; last[row] = Math.max(q, p + 0.8); g.fillStyle = color(s); g.fillRect(p, row, Math.max(0.8, q - p - (q - p > 3 ? 1 : 0)), h); if (s[4] !== undefined && h > 11 && q - p > 34) { g.fillStyle = "#fff"; g.fillText(cut(g, s[4], q - p - 8), p + 4, row + h / 2); } } };
	for (const l of lanes) {
		l.y = y; g.fillStyle = css("--text-primary"); g.fillText(l[0], 0, y + Math.min(l[1], 20) / 2);
		if (l[2] === "slices") bars(R.slices.map((s) => [s[0], s[1]]), () => y, l[1] - 6, () => blue);
		if (l[2] === "spans") bars(R.spans.filter((s) => s[3] < 8).toSorted((p, q) => p[0] - q[0]), (s) => y + 15 * s[3], 13, (s) => colors()[kind(s[4])]);
		if (l[2] === "calls") bars(R.calls.map((c) => [c[0], c[1]]), () => y, 12, () => aqua);
		if (l[2] === "output") { g.fillStyle = blue; for (const o of R.output) if (o[0] >= a && o[0] <= b) g.fillRect(x(o[0]) - 1, y, 2, 12); }
		if (l[2] === "heap") {
			const h = l[1], c = R.curve, Y = (v) => y + h - (v / R.top) * (h - 6);
			let v = 0, i = 0; while (i < c.length && c[i][0] < a) v = c[i++][1];
			g.beginPath(); g.moveTo(LEFT, Y(v)); let px = LEFT, lo = v, hi = v;
			for (; i < c.length && c[i][0] <= b; i++) { const q = x(c[i][0]); if (q - px > 0.7) { g.lineTo(px, Y(hi)); g.lineTo(px, Y(lo)); g.lineTo(px, Y(v)); g.lineTo(q, Y(v)); px = q; lo = hi = v; } v = c[i][1]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
			g.lineTo(px, Y(hi)); g.lineTo(px, Y(lo)); g.lineTo(px, Y(v)); g.lineTo(LEFT + w, Y(v));
			g.strokeStyle = blue; g.lineWidth = 1.5; g.lineJoin = "round"; g.stroke(); g.lineTo(LEFT + w, y + h); g.lineTo(LEFT, y + h); g.closePath(); g.globalAlpha = 0.12; g.fillStyle = blue; g.fill(); g.globalAlpha = 1;
			g.fillStyle = ink; g.fillText(size(R.top), 0, y + 26); g.fillText("at most", 0, y + 42);
		}
		y += l[1] + 12;
	}
	if (drag && Math.abs(drag[1] - drag[0]) > 2) { g.fillStyle = css("--wash"); g.fillRect(Math.min(...drag), 18, Math.abs(drag[1] - drag[0]), H); }
	if (hover !== null && !drag) { g.fillStyle = ink; g.fillRect(hover, 18, 1, H); }
}
const at = (e, c) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, moment = (px) => a + Math.min(1, Math.max(0, (px - LEFT) / ($("time").clientWidth - LEFT - 8))) * (b - a);
function tip(e, value, ...more) { const t = $("tip"); if (value === undefined) { t.hidden = true; return; } const s = document.createElement("b"); s.textContent = value; t.replaceChildren(s, ...more.filter(Boolean).map((m) => { const d = document.createElement("div"); d.textContent = m; return d; })); t.hidden = false; t.style.left = `${Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8)}px`; t.style.top = `${Math.min(e.clientY + 16, innerHeight - t.offsetHeight - 8)}px`; }
$("time").onpointerdown = (e) => { const p = Math.max(LEFT, at(e, $("time"))[0]); drag = [p, p]; $("time").setPointerCapture(e.pointerId); };
$("time").onpointermove = (e) => {
	const [px, py] = at(e, $("time"));
	if (drag) { drag[1] = Math.max(LEFT, px); return timeline(); }
	hover = px >= LEFT ? px : null; timeline();
	if (hover === null) return tip();
	const t = moment(px), near = (3 * (b - a)) / $("time").clientWidth, l = lanes.find((l) => py >= l.y && py <= l.y + l[1]), over = (s) => s[0] - near <= t && s[1] + near >= t, say = [];
	if (l?.[2] === "spans") { const s = R.spans.filter((s) => over(s) && s[3] === Math.floor((py - l.y) / 15)).toSorted((p, q) => p[1] - p[0] - (q[1] - q[0]))[0]; if (s) say.push(s[4], `${num(s[5])} instructions, ${time(s[1] - s[0])}`, `thread ${s[2]}`); }
	if (l?.[2] === "calls") { const s = R.calls.find(over); if (s) say.push(`${s[3]}${s[4] ? ` ${s[4]}` : ""}`, s[5] && `gave ${s[5]}`, `${time(s[1] - s[0])}, thread ${s[2]}`); }
	if (l?.[2] === "slices") { const s = R.slices.find(over); if (s) say.push(`thread ${s[2]} has the processor`, `for ${time(s[1] - s[0])}`); }
	if (l?.[2] === "output") { const s = R.output.filter((o) => Math.abs(o[0] - t) < near).at(-1); if (s) say.push(s[1]); }
	if (l?.[2] === "heap") { let v = 0; for (const c of R.curve) { if (c[0] > t) break; v = c[1]; } say.push(`${size(v)} held`); }
	if (say.length) tip(e, say[0], ...say.slice(1), `at ${time(R.from + t)}`); else tip(e, time(R.from + t));
};
$("time").onpointerup = () => { if (drag && Math.abs(drag[1] - drag[0]) > 4) { const [p, q] = [moment(Math.min(...drag)), moment(Math.max(...drag))]; if (q - p >= 10) { a = p; b = q; } } drag = null; draw(); };
$("time").onpointerleave = () => { hover = null; tip(); if (!drag) timeline(); };
const zoom = (f) => { const m = (a + b) / 2, h = Math.max(5, ((b - a) / 2) * f), T = R.to - R.from; a = Math.max(0, m - h); b = Math.min(T, m + h); draw(); }, move = (f) => { const d = Math.max(-a, Math.min(R.to - R.from - b, (b - a) * f)); a += d; b += d; draw(); };
$("time").onkeydown = (e) => { const k = { ArrowLeft: () => move(-0.25), ArrowRight: () => move(0.25), "+": () => zoom(0.5), "=": () => zoom(0.5), "-": () => zoom(2) }[e.key]; if (k) { e.preventDefault(); k(); } };
$("in").onclick = () => zoom(0.5); $("out").onclick = () => zoom(2); $("left").onclick = () => move(-0.5); $("right").onclick = () => move(0.5); $("all").onclick = () => { a = 0; b = Math.max(1, R.to - R.from); draw(); };

// ---- the flame graph ----------------------------------------------------------------------------------------------------------------------

function tree(w) {
	const top = { n: "all", v: 0, self: 0, kids: new Map(), f: null };
	for (const [s, v] of w) { let x = top; x.v += v; for (const f of path(s)) { const n = R.frames[f][0]; let k = x.kids.get(n); if (!k) x.kids.set(n, (k = { n, v: 0, self: 0, kids: new Map(), f, up: x })); k.v += v; x = k; } x.self += v; }
	return top;
}
let top_;
function burn(w) { if (w) top_ = tree(w);
	let from = top_; if (root) { for (const n of root) from = from?.kids.get(n); if (!from) { root = null; from = top_; } }
	const boxes = [], W = $("flame").clientWidth, walk = (x, l, d) => { const wide = (x.v / (from.v || 1)) * W; if (wide < 0.5) return; boxes.push([l, d, wide, x]); let p = l; for (const k of [...x.kids.values()].sort((p, q) => q.v - p.v)) { walk(k, p, d + 1); p += (k.v / (from.v || 1)) * W; } };
	if (from.v) walk(from, 0, 0);
	const rows = boxes.reduce((m, x) => Math.max(m, x[1] + 1), 1), [g] = fit($("flame"), Math.max(40, rows * 19)), c = colors(), q = find.toLowerCase();
	if (!from.v) { g.fillStyle = css("--text-secondary"); g.fillText("Nothing in this part.", 0, 14); }
	for (const [l, d, w, x] of boxes) { const hit = !q || x.n.toLowerCase().includes(q); g.globalAlpha = hit ? 1 : 0.22; g.fillStyle = x.n === "all" && !x.f ? c[2] : c[kind(x.n)]; g.fillRect(l, d * 19, Math.max(0.5, w - (w > 3 ? 1 : 0)), 18); if (w > 34) { g.fillStyle = kind(x.n) === 2 || !x.f ? css("--text-primary") : "#fff"; if (kind(x.n) === 1) g.fillStyle = "#10201c"; g.fillText(cut(g, x.n, w - 8), l + 4, d * 19 + 9); } }
	g.globalAlpha = 1; flame = boxes; $("whole").hidden = !root;
}
const under = (e) => { const [x, y] = at(e, $("flame")), d = Math.floor(y / 19); return flame.find((f) => f[1] === d && x >= f[0] && x < f[0] + Math.max(1, f[2]))?.[3]; }, unit = (v) => (mode === "cpu" ? `${num(v)} instructions` : size(v));
$("flame").onpointermove = (e) => { const x = under(e); $("flame").style.cursor = x ? "pointer" : ""; if (!x) return tip(); const [, file, line] = x.f === null ? [] : R.frames[x.f]; tip(e, x.n, `${unit(x.v)}, ${pct(x.v / top_.v)} of all`, x.self && `${unit(x.self)} in itself`, file && `${file}${line ? `:${line}` : ""}`); };
$("flame").onpointerleave = () => tip();
$("flame").onclick = (e) => { let x = under(e); if (!x) return; const p = []; for (; x?.up; x = x.up) p.unshift(x.n); root = p.length ? p : null; burn(); };
$("whole").onclick = () => { root = null; burn(); };
$("find").oninput = (e) => { find = e.target.value; burn(); };

// ---- the table, the numbers -------------------------------------------------------------------------------------------------------------------

const inside = (n) => n.startsWith("std.rt.") || n.startsWith("__blood_");
function table(w) {
	const m = new Map(); let all = 0;
	for (const [s, v] of w) {
		all += v; const p = path(s);
		if (mode === "cpu") { const seen = new Set(); p.forEach((f, i) => { const n = R.frames[f][0]; let x = m.get(n); if (!x) m.set(n, (x = { n, where: R.frames[f][1], self: 0, v: 0 })); if (i === p.length - 1) x.self += v; if (!seen.has(n)) { seen.add(n); x.v += v; } }); }
		else { let i = p.length - 1; while (i > 0 && inside(R.frames[p[i]][0])) i--; let j = i; while (j > 0 && R.frames[p[j]][0].startsWith("std.")) j--; if (R.frames[p[j]][0].startsWith("std.") || kind(R.frames[p[j]][0]) === 2) j = i; const [n, file, line] = R.frames[p[i]], [an, af, al] = R.frames[p[j]], k = `${n}|${file}|${line}|${an}|${al}`; let x = m.get(k); if (!x) m.set(k, (x = { n: i === j ? n : `${an}, through ${n}`, where: `${af}${al ? `:${al}` : ""}`, self: 0, v: 0 })); x.self += v; }
	}
	const rows = [...m.values()].sort((p, q) => q.self - p.self || q.v - p.v).slice(0, 25), cell = (tag, c, s) => { const x = document.createElement(tag); if (c) x.className = c; x.textContent = s; return x; }, row = (tag, cells) => { const x = document.createElement("tr"); x.append(...cells.map(([c, s]) => cell(tag, c, s))); return x; };
	$("th").textContent = mode === "cpu" ? "Functions with the most instructions" : { allocated: "Who asked for memory", held: "Who holds memory", grown: "Where memory grew" }[mode] ?? "";
	$("table").replaceChildren(row("th", mode === "cpu" ? [["n", "in itself"], ["n", ""], ["n", "with what it calls"], ["n", ""], ["", "function"], ["", "file"]] : [["n", "bytes"], ["n", ""], ["", "place"], ["", "file and line"]]), ...rows.map((x) => row("td", mode === "cpu" ? [["n", num(x.self)], ["n", pct(x.self / all)], ["n", num(x.v)], ["n", pct(x.v / all)], ["f", x.n], ["f", x.where]] : [["n", num(x.self)], ["n", pct(x.self / all)], ["f", x.n], ["f", x.where]])));
}
function draw() {
	const w = weights(); if (!w.size) w.clear();
	for (const x of $("modes").children) x.setAttribute("aria-pressed", x.dataset.m === mode);
	$("window").textContent = `${time(R.from + a)} to ${time(R.from + b)}, ${time(b - a)} of virtual time`;
	$("what").textContent = says();
	const S = [], within = R.samples.t.filter((t) => t >= a && t < b).length; if (R.samples.t.length) S.push([num(within), "samples"]);
	if (R.blocks) { let n = 0, s = 0, h = 0; const { born, died, size: z } = R.blocks; for (let i = 0; i < born.length; i++) { if (born[i] >= a && born[i] <= b) { n++; s += z[i]; } if (born[i] <= b && (died[i] < 0 || died[i] > b)) h += z[i]; } S.push([num(n), "allocations"], [size(s), "allocated"], [size(h), "held at the end"]); }
	const c = R.calls.filter((c) => c[1] >= a && c[0] <= b).length; if (R.calls.length) S.push([num(c), "system calls"]);
	$("stats").replaceChildren(...S.map(([v, l]) => { const d = document.createElement("div"), x = document.createElement("b"), y = document.createElement("span"); x.textContent = v; y.textContent = l; y.className = "soft"; d.append(x, y); return d; }));
	timeline(); burn(w); table(w);
	$("again").hidden = !D.command; $("command").textContent = `${D.command} --from ${Math.floor(R.from + a)} --until ${Math.ceil(R.from + b)} --cpu 1`;
}
$("copy").onclick = async () => { try { await navigator.clipboard.writeText($("command").textContent); $("copy").textContent = "Copied"; } catch { getSelection().selectAllChildren($("command")); } };
$("title").textContent = D.title;
$("run").replaceChildren(...D.runs.map((r, i) => { const o = document.createElement("option"); o.value = i; o.textContent = `${r.name} on ${r.machine}, process ${r.pid}`; return o; })); $("run").hidden = D.runs.length < 2; $("run").onchange = (e) => choose(+e.target.value);
if (D.runs.length) { const r = D.runs[0]; $("about").textContent = `${r.name}, looked at from outside while it ran in rekernel.${D.every ? ` One sample in ${num(D.every)} ${D.every === 1 ? "instruction" : "instructions"}.` : ""}${r.told ? (r.agrees ? ` ${num(r.told.allocs)} allocations, as the program's own counters say.` : " THE COUNT OF ALLOCATIONS IS NOT WHAT THE PROGRAM'S OWN COUNTERS SAY: don't trust it.") : ""}${r.unplaced ? ` Of ${num(r.unplaced)} it isn't known which block they got: they are missing from what is held.` : ""}`; choose(0); addEventListener("resize", draw); matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw); } else $("about").textContent = "None of the programs ran while they were looked at.";
