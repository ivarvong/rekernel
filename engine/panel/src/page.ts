// SPDX-License-Identifier: MIT
// The page. It shows what the machine's side tells it, and asks it for things. It has no part in what happens in the machine.
import { PACES, SLIDERS } from "./controls.ts";
import { Flame } from "./flame.ts";
import { type Ask, CALM, type Conditions, type Line, type Mark, type Row, type State, type Tell } from "./protocol.ts";
import { SCENARIOS, SYSTEMS, type Verdict, scenario, settled } from "./scenarios.ts";
import { Screen, keysOf } from "./terminal.ts";
import { Timeline, short } from "./timeline.ts";

const $ = <E extends HTMLElement = HTMLElement>(id: string): E => document.getElementById(id) as E;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, o: Partial<HTMLElementTagNameMap[K]> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] { const e = Object.assign(document.createElement(tag), o); e.append(...inside); return e; }
const count = (n: number): string => n.toLocaleString("en-US");

// ---- the other side ---------------------------------------------------------------------------------------------------------------------------

/** The page may be one file, with everything in it. */
const inside = document.getElementById("file-worker.js") !== null;
function file(name: string): Uint8Array<ArrayBuffer> {
	const s = document.getElementById(`file-${name}`)!.textContent!, quick = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }).fromBase64;
	return quick ? quick.call(Uint8Array, s) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
let worker: Worker | undefined, code: string | undefined, quiet: ReturnType<typeof setTimeout> | undefined;
/** Starts the machine's side, or starts it afresh: that ends whatever it was doing. */
function start(): void {
	worker?.terminate();
	state = "loading"; showState();
	step("Starting the worker");
	try {
		if (typeof (WebAssembly as { Suspending?: unknown }).Suspending !== "function") throw new Error("This browser can't run the page. It needs Chrome or Edge 137, Firefox 153, Safari 27, or a later one.");
		if (inside) code ??= URL.createObjectURL(new Blob([file("worker.js")], { type: "text/javascript" }));
		const w = (worker = new Worker(code ?? new URL("worker.js", document.baseURI), { type: "module" }));
		w.onerror = (e) => { if (w !== worker) return; worker = undefined; hear({ say: "state", state: "failed", why: `The worker didn't start: ${e.message || "the browser gives no reason"}` }); };
		w.onmessage = ({ data }: MessageEvent<Tell | { want: string }>) => { if (w !== worker) return; if ("want" in data) { const bytes = file(data.want); w.postMessage({ file: data.want, bytes }, [bytes.buffer]); } else hear(data); };
		if (inside) w.postMessage({ inside: true });
	} catch (e) { worker = undefined; hear({ say: "state", state: "failed", why: e instanceof Error ? e.message : String(e) }); }
}
const ask = (a: Ask): void => worker?.postMessage(a);
/** Another run. It doesn't wait for one that is still being made. */
function fresh(a: Ask): void { if (state === "loading" || state === "busy" || !worker) start(); ask(a); }
/** What it does before there is anything to see. If one step takes long, the reader hears which. */
function step(text: string): void {
	clearTimeout(quiet); note(`${text}.`);
	quiet = setTimeout(() => { if (state === "loading") note(`${text}. This has taken 15 seconds without a sign of life, so this browser may not allow it.`, true); }, 15_000);
}

// ---- what is shown ----------------------------------------------------------------------------------------------------------------------------

let state: State = "loading", id = SCENARIOS[0]!.id, options: Record<string, string> = {}, machines: string[] = [], disks: string[] = [], conditions: Conditions = CALM, cut = false;
let lines: Line[] = [], rows: (Row & { skipped?: number })[] = [], marks: Mark[] = [], folded = "", since = 0, every = 1;
/** "output", or the machine whose shell shows. */ let term = "output", view = "trace";
const screens = new Map<string, Screen>(), flame = new Flame($("flame"));
const timeline = new Timeline($<HTMLCanvasElement>("timeline"), (t) => { showBack(t); showRows(true); });

/** What the buttons can do now. */
function showState(): void {
	const live = state === "running" || state === "paused", stops = state === "loading" || state === "busy";
	$("play").textContent = stops ? "Stop" : state === "paused" ? "Play" : "Pause";
	$<HTMLButtonElement>("play").disabled = !live && !stops;
	for (const b of ["step", "again", "share", "power"]) $<HTMLButtonElement>(b).disabled = !live;
	if (state === "ended") for (const b of ["power", "again", "share"]) $<HTMLButtonElement>(b).disabled = false;
	for (const x of document.querySelectorAll<HTMLInputElement | HTMLButtonElement>("#sliders input, #buttons button, #line button, #moments button, #back")) x.disabled = !live && !(state === "ended" && x.dataset.power !== undefined) && !((state === "ended" || state === "failed") && (x.id === "back" || x.parentElement?.id === "moments"));
	if (state === "failed") $("verdict").replaceChildren();
}
function hear(m: Tell): void {
	switch (m.say) {
		case "loading": step(m.got < m.of ? `Loading ${(m.got / 1e6).toFixed(1)} of ${(m.of / 1e6).toFixed(1)} MB` : "Unpacking"); return;
		case "progress": note(`Running it again, ${Math.min(99, Math.floor((100 * m.t) / Math.max(1, m.of)))}%.`); clearTimeout(quiet); return;
		case "state":
			state = m.state; showState();
			if (m.state === "loading") step(m.why ?? "Loading"); else clearTimeout(quiet);
			if (m.state === "failed") note(m.why ?? "It stopped.", true); else if (m.state === "ended") note("The machine has shut down. Cut the power to start it again, or go back.", true); else if (m.state === "busy" && m.why) note(`${m.why}.`);
			return;
		case "begin": begin(m); return;
		case "news": news(m); return;
		case "profile": folded = m.folded; since = m.since; every = m.every; showProfile(); return;
		case "mark":
			marks.push(m.mark); timeline.marks.push(m.mark); timeline.draw(); showMoments();
			if (m.mark.what === "power") { screens.get(m.mark.machine!)?.clear(); if (m.mark.atRisk !== undefined) note(m.mark.atRisk ? `${count(m.mark.atRisk)} ${m.mark.atRisk === 1 ? "write wasn't" : "writes weren't"} on the disk yet when the power went.` : "No write was waiting for the disk when the power went. This page doesn't see files made by cp or cat, or new folders."); }
			return;
		case "conditions": conditions = m.conditions; cut = m.cut; showControls(); return;
		case "back": {
			timeline.back(m.t, m.marks); marks = [...m.marks]; lines = []; rows = []; for (const s of screens.values()) s.clear();
			showMoments(); showBack(null); showTime(m.t);
			const code = (s: string): HTMLElement => el("code", { textContent: s });
			$("note").className = "";
			if (m.was !== undefined && m.was !== m.is) note(`This isn't the state it had then: ${m.was}, and now ${m.is}. That is a bug in rekernel.`, true);
			else { $("note").style.color = ""; $("note").replaceChildren(`Back at ${show(m.t)}. ${m.was ? "All memory and disks are the same as then, state " : "State "}`, code(m.is), "."); }
			return;
		}
		case "again": note(m.same ? `${m.ms ? `Ran it again in ${(m.ms / 1000).toFixed(1)} s, with the same result` : "This is the shared run, with the same result"}: ${count(m.events)} events, state ${m.digest}.` : `The second run was different. That is a bug in rekernel. ${m.why ?? ""}`, !m.same); return;
		case "shared": {
			const web = /^https?:$/.test(location.protocol) && self.origin !== "null" && self === self.top;
			$<HTMLTextAreaElement>("shared").value = web ? `${location.href.split("#")[0]}#run-${m.text}` : m.text;
			
			$<HTMLDialogElement>("sharing").showModal();
			return;
		}
		case "no": note(m.why, true); return;
	}
}
const note = (text: string, bad = false): void => { const n = $("note"); n.textContent = text; n.style.color = bad ? "var(--hot)" : ""; };
const show = (t: number): string => (t < 1e9 ? `${(t / 1e6).toFixed(3)} ms` : `${(t / 1e9).toFixed(4)} s`);
const showTime = (t: number): void => { $("time").textContent = t < 1e9 ? `${(t / 1e6).toFixed(1)} ms` : `${(t / 1e9).toFixed(3)} s`; $("timeline").setAttribute("aria-valuemax", String(Math.round(t / 1e6))); $("timeline").setAttribute("aria-valuenow", String(Math.round((timeline.at ?? t) / 1e6))); $("timeline").setAttribute("aria-valuetext", short(timeline.at ?? t)); };

function begin(m: Extract<Tell, { say: "begin" }>): void {
	({ machines, disk: disks, options } = m); id = m.scenario; conditions = CALM; cut = false; lines = []; rows = []; marks = []; folded = ""; flame.clear();
	screens.clear(); for (const x of machines) screens.set(x, new Screen());
	const s = scenario(id);
	$<HTMLSelectElement>("scenario").value = id; $<HTMLSelectElement>("pace").value = String(m.pace);
	term = s.shell ? machines[0]! : "output"; view = "trace";
	timeline.reset(machines.length > 1);
	note(`${machines.length > 1 ? `${machines.length} machines` : "One machine"}, ${m.memory} MB of memory, ${m.system}.`);
	built = ""; judged = ""; showIntro(); showControls(); showTabs(); showMoments(); showBack(null); showTime(0); showVerdict(); showScreen(); showRows(true);
}
let verdictAt = 0;
function news(m: Extract<Tell, { say: "news" }>): void {
	timeline.add(m.t, m.marks); showTime(m.t);
	for (const l of m.lines) lines.push(l);
	if (m.skipped) rows.push({ t: m.rows[0]?.t ?? m.t, kind: "skip", machine: "", text: "", skipped: m.skipped });
	for (const r of m.rows) rows.push(r);
	if (rows.length > 6000) rows.splice(0, 2000);
	for (const s of m.shown) { const x = screens.get(s.machine); if (s.text === undefined) x?.clear(); else x?.put(s.text); }
	if (term === "output" ? m.lines.length : m.shown.some((s) => s.machine === term)) showScreen();
	if (m.rows.length) showRows();
	$("files").replaceChildren(...(m.atRisk.length ? m.atRisk.map((f) => el("li", {}, el("code", { textContent: machines.length > 1 ? `${f.machine}: ${f.file}` : f.file }), el("b", { textContent: count(f.writes) }))) : [el("li", { textContent: "None now." })]));
	const n = m.atRisk.reduce((n, f) => n + f.writes, 0), tab = document.querySelector<HTMLElement>("#views [data-view=risk]");
	if (tab) tab.textContent = n ? `Not flushed (${count(n)})` : "Not flushed";
	if (m.lines.length && performance.now() - verdictAt > 120) showVerdict(); else if (m.lines.length) later();
}
let timer: ReturnType<typeof setTimeout> | undefined;
/** The last news before a pause must not wait for the next. */
function later(): void { timer ??= setTimeout(() => { timer = undefined; showVerdict(); }, 150); }
function showVerdict(): void {
	verdictAt = performance.now();
	const v: Verdict | undefined = scenario(id).verdict(lines, marks, options);
	// Whoever listens hears it when the judgement changes, and not every number.
	const now = v?.good === undefined ? "" : String(v.good);
	if (now !== judged) { judged = now; $("said").textContent = now && v!.text; }
	if (state !== "failed") $("verdict").replaceChildren(...(v ? [...v.figures.map((f) => el("div", { className: f.bad ? "bad" : "" }, el("b", { textContent: f.value }), " ", el("span", { textContent: f.label }))), el("p", { textContent: v.text, className: v.good === false ? "bad" : "" })] : []));
}
function showIntro(): void {
	const s = scenario(id);
	$("title").textContent = s.title; $("about").textContent = s.about; $("hint").textContent = s.hint;
	if ($("options").dataset.of === id) { for (const i of document.querySelectorAll<HTMLInputElement>("#options input")) i.checked = options[i.name] === i.value; return; }
	$("options").dataset.of = id;
	$("options").replaceChildren(...s.options.map((o) => el("fieldset", {}, el("legend", { textContent: o.label }), el("div", { className: "seg" }, ...o.choices.map((c) => {
		const i = el("input", { type: "radio", name: o.name, value: c.value, checked: options[o.name] === c.value });
		i.onchange = () => { options = { ...options, [o.name]: c.value }; fresh({ do: "open", scenario: id, options, pace: Number($<HTMLSelectElement>("pace").value) }); };
		return el("label", {}, i, c.label);
	})))));
}

// ---- faults and moments -----------------------------------------------------------------------------------------------------------------------

/** The scenario that the controls were made for: they stay in place, so that the keyboard's focus does. */
let built = "", judged = "";
function showControls(): void {
	const many = machines.length > 1, first = scenario(id).first, main = disks[0] ?? machines[0];
	if (built !== id) {
		built = id;
		const power = (m: string): HTMLButtonElement => { const b = el("button", { type: "button", className: "hot", textContent: many ? `Cut the power of ${m}` : "Cut the power", onclick: () => ask({ do: "power", machine: m }) }); b.dataset.power = ""; return b; };
		$("buttons").replaceChildren(...machines.map(power), ...(many ? [el("button", { type: "button", id: "cut", onclick: () => ask({ do: "cut", cut: !cut }) })] : []));
		$("sliders").replaceChildren(...SLIDERS.filter((s) => (s.needs !== "disk" || disks.length) && (s.needs !== "network" || many)).sort((a, b) => Number(b.name === first) - Number(a.name === first)).map((s) => {
			const out = el("output", {}), i = el("input", { type: "range", min: "0", max: String(s.steps.length - 1), step: "1", id: `slider-${s.name}` }), value = (): number => s.steps[Number(i.value)]!;
			out.htmlFor.add(i.id);
			i.oninput = () => { out.textContent = s.say(value()); i.setAttribute("aria-valuetext", s.say(value())); };
			i.onchange = () => ask({ do: "conditions", conditions: { ...conditions, ...Object.fromEntries(SLIDERS.flatMap((x) => { const y = document.getElementById(`slider-${x.name}`) as HTMLInputElement | null; return y ? [[x.name, x.steps[Number(y.value)]!]] : []; })) } });
			return el("label", { className: "slide", htmlFor: i.id }, s.label, out, i);
		}));
		$("power").onclick = () => { if (main) ask({ do: "power", machine: main }); };
	}
	for (const s of SLIDERS) {
		const i = document.getElementById(`slider-${s.name}`) as HTMLInputElement | null;
		if (!i) continue;
		const at = Math.max(0, s.steps.indexOf(conditions[s.name]));
		i.value = String(at); i.setAttribute("aria-valuetext", s.say(conditions[s.name])); i.parentElement!.classList.toggle("on", at > 0); i.parentElement!.querySelector("output")!.textContent = s.say(conditions[s.name]);
	}
	const c = document.getElementById("cut"); if (c) { c.textContent = cut ? "Mend the network" : "Cut the network"; c.className = cut ? "strong" : ""; }
	showState();
}
function showMoments(): void { $("moments").replaceChildren(...marks.slice(-3).map((m) => el("button", { type: "button", textContent: `Back to before: ${m.label[0]!.toLowerCase()}${m.label.slice(1)}`, onclick: () => ask({ do: "back", t: m.t }) }))); }
function showBack(t: number | null): void { const b = $<HTMLButtonElement>("back"); b.hidden = t === null; if (t !== null) { b.textContent = `Back to ${show(t)}`; b.onclick = () => ask({ do: "back", t }); } }

// ---- the terminal and the telemetry -----------------------------------------------------------------------------------------------------------

function tabs(where: string, all: [string, string][], now: () => string, pick: (x: string) => void, key: string): void {
	$(where).replaceChildren(...all.map(([x, label]) => { const b = el("button", { type: "button", textContent: label, onclick: () => { pick(x); for (const o of $(where).children) o.setAttribute("aria-selected", String((o as HTMLElement).dataset[key] === now())); } }); b.role = "tab"; b.dataset[key] = x; b.setAttribute("aria-selected", String(x === now())); return b; }));
}
function showTabs(): void {
	tabs("terms", [["output", "Output"], ...machines.map((m): [string, string] => [m, machines.length > 1 ? `Shell on ${m}` : "Shell"])], () => term, (x) => { term = x; if (x !== "output") ask({ do: "shell", machine: x }); showScreen(); }, "term");
	tabs("views", [["trace", "Trace"], ["profile", "Profile"], ...(disks.length ? [["risk", "Not flushed"] as [string, string]] : [])], () => view, (x) => { view = x; showView(); }, "view");
	showView();
}
function showView(): void { for (const v of ["trace", "profile", "risk"]) $(v).hidden = v !== view; showRows(true); showProfile(); }
function showScreen(): void {
	const s = $("screen"), low = s.scrollHeight - s.scrollTop - s.clientHeight < 40;
	$("line").hidden = term === "output";
	if (term === "output") {
		const parts: (Node | string)[] = [], cuts = marks.filter((m) => m.what === "power"), many = machines.length > 1;
		let c = 0;
		for (const l of lines.slice(-400)) { while (c < cuts.length && cuts[c]!.t <= l.t) { if (cuts[c]!.t >= (lines.at(-400)?.t ?? 0)) parts.push(el("span", { className: "cut", textContent: `the power went, at ${show(cuts[c]!.t)}\n` })); c++; } parts.push(`${many ? `${l.machine}: ` : ""}${l.text}\n`); }
		s.replaceChildren(...parts);
	} else {
		const x = screens.get(term)!, t = x.text, at = t.lastIndexOf("\n") + 1 + x.x;
		s.replaceChildren(t.slice(0, at), el("i", { textContent: t[at] && t[at] !== "\n" ? t[at] : " " }), t.slice(at + 1));
	}
	if (low) s.scrollTop = s.scrollHeight;
}
const KINDS: [string, string, (r: Row) => boolean][] = [["all", "Everything", () => true], ["call", "System calls", (r) => r.kind === "call"], ["program", "Programs", (r) => r.kind === "start" || r.kind === "exit"], ["output", "Output", (r) => r.kind === "output"], ["disk", "Disk", (r) => r.kind === "disk"], ["frame", "Network", (r) => r.kind === "frame"], ["bad", "Faults and errors", (r) => !!r.bad]];
let rowsAt = 0, rowsTimer: ReturnType<typeof setTimeout> | undefined;
function showRows(now = false): void {
	if (view !== "trace") return;
	const wait = 180 - (performance.now() - rowsAt);
	if (!now && wait > 0) { rowsTimer ??= setTimeout(() => { rowsTimer = undefined; showRows(true); }, wait); return; }
	const list = $("rows"), low = list.scrollHeight - list.scrollTop - list.clientHeight < 40, pointed = timeline.at !== null;
	// Whoever reads further up isn't disturbed.
	if (!low && !now) return;
	rowsAt = performance.now();
	const kind = KINDS.find((k) => k[0] === $<HTMLSelectElement>("kind").value)?.[2] ?? KINDS[0]![2], find = $<HTMLInputElement>("find").value.toLowerCase(), all = !find && $<HTMLSelectElement>("kind").value === "all";
	let shown = rows.filter((r) => (r.skipped ? all : kind(r) && (!find || r.text.toLowerCase().includes(find))));
	let near = -1;
	if (pointed) { const i = shown.findIndex((r) => r.t > timeline.at!), at = i < 0 ? shown.length : i; shown = shown.slice(Math.max(0, at - 60), at + 60); near = Math.min(at, 60) - 1; } else shown = shown.slice(-150);
	const many = machines.length > 1;
	list.replaceChildren(...shown.map((r, i) => {
		if (r.skipped) return el("li", { className: "skip" }, el("time"), el("span", { textContent: `${count(r.skipped)} more, too fast to list` }));
		const li = el("li", { tabIndex: -1, className: `${r.bad ? "bad" : ""}${i === near ? " at" : ""}` }, el("time", { textContent: show(r.t) }), el("span", { textContent: `${many ? `${r.machine}: ` : ""}${r.text}` }));
		li.onclick = () => { timeline.at = r.t; timeline.draw(); showBack(r.t); for (const x of list.children) x.classList.toggle("at", x === li); };
		return li;
	}));
	(list.lastElementChild as HTMLElement | null)?.setAttribute("tabindex", "0");
	if (near >= 0) list.children[near]?.scrollIntoView({ block: "center" }); else if (low) list.scrollTop = list.scrollHeight;
}
function showProfile(): void {
	if (view !== "profile") return;
	const n = flame.show(folded);
	$("about-profile").textContent = n ? `Where the programs spent ${count(Math.round((n * every) / 1e6))} million instructions${since ? ` since ${show(since)}` : ""}. Select a function to zoom in. [file] means that its functions have no names.` : "Nothing yet.";
}

// ---- what the reader does ---------------------------------------------------------------------------------------------------------------------

const type = (keys: string): void => { if (term !== "output") ask({ do: "type", machine: term, keys }); };
function wire(): void {
	$("scenario").append(...SCENARIOS.map((s) => el("option", { value: s.id, textContent: s.title })));
	$("system").append(...SYSTEMS.map((s) => el("option", { value: s.id, textContent: s.label })));
	$("pace").append(...PACES.map((p) => el("option", { value: String(p.pace), textContent: p.label })));
	$("kind").append(...KINDS.map(([v, t]) => el("option", { value: v, textContent: t })));
	$<HTMLSelectElement>("scenario").onchange = (e) => { const v = (e.target as HTMLSelectElement).value; id = v; options = settled(scenario(v)); forget(); showIntro(); fresh({ do: "open", scenario: v }); };
	$<HTMLSelectElement>("pace").onchange = (e) => ask({ do: "pace", pace: Number((e.target as HTMLSelectElement).value) });
	$("play").onclick = () => {
		// To stop what can't be interrupted, its worker ends. Then there is no run left, so another one begins.
		if (state === "loading" || state === "busy") { forget(); fresh({ do: "open", scenario: id, options }); return; }
		if (state === "paused") { timeline.at = null; showBack(null); timeline.draw(); showRows(true); } ask({ do: state === "paused" ? "play" : "pause" });
	};
	$("step").onclick = () => ask({ do: "step" });
	$("again").onclick = () => ask({ do: "again" });
	$("share").onclick = () => ask({ do: "share" });
	$("kind").onchange = $("find").oninput = () => showRows(true);
	const dialog = $<HTMLDialogElement>("sharing");
	$("close").onclick = () => dialog.close();
	$("copy").onclick = async () => { const t = $<HTMLTextAreaElement>("shared"); t.select(); try { await navigator.clipboard.writeText(t.value); $("copy").textContent = "Copied"; } catch { $("copy").textContent = "Selected, copy it now"; } setTimeout(() => { $("copy").textContent = "Copy"; }, 2000); };
	$("open").onclick = () => { const v = $<HTMLTextAreaElement>("pasted").value.trim().replace(/^[^]*#run-/, ""); if (v) { dialog.close(); fresh({ do: "openShared", text: v }); } };
	// The screen takes keys one by one, and the line below it whole commands, which suits a phone's keyboard.
	$("screen").addEventListener("keydown", (e) => { if (term === "output") return; const k = keysOf(e) ?? (e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined); if (k === undefined) return; if (e.key === "Tab" && e.shiftKey) return; if (e.ctrlKey && e.key === "c" && String(getSelection())) return; e.preventDefault(); type(k); });
	$("rows").addEventListener("keydown", (e) => { const li = (e.target as HTMLElement).closest("li"), to = e.key === "ArrowDown" ? li?.nextElementSibling : e.key === "ArrowUp" ? li?.previousElementSibling : undefined; if (to) { e.preventDefault(); (to as HTMLElement).focus(); } else if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); li.click(); } });
	for (const t of ["terms", "views"]) $(t).addEventListener("keydown", (e) => { const b = (e.target as HTMLElement).closest("button"), to = e.key === "ArrowRight" ? b?.nextElementSibling : e.key === "ArrowLeft" ? b?.previousElementSibling : undefined; if (to) { e.preventDefault(); (to as HTMLElement).focus(); (to as HTMLElement).click(); } });
	$("screen").addEventListener("paste", (e) => { const s = e.clipboardData?.getData("text"); if (s && term !== "output") { e.preventDefault(); type(s.replace(/\r?\n/g, "\r")); } });
	$<HTMLFormElement>("line").onsubmit = (e) => { e.preventDefault(); const i = $<HTMLInputElement>("command"); type(`${i.value}\r`); i.value = ""; };
	$("stop").onclick = () => type("\x03");
	addEventListener("resize", () => timeline.draw());
	matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => timeline.draw());
}
wire();
/** The address names the scenario from now on, and no shared run, so that loading the page again doesn't bring back one that never ends. */
function forget(): void { try { history.replaceState(null, "", `#${id}`); } catch { /* a page in a frame may not */ } }
/** By the address: a shared run, or a scenario by its name. */
function go(): void {
	const h = location.hash.slice(1), s = SCENARIOS.find((x) => x.id === h) ?? SCENARIOS[0]!;
	id = s.id; options = settled(s);
	if (h.startsWith("run-")) { fresh({ do: "openShared", text: h.slice(4) }); return; }
	showIntro();
	fresh({ do: "open", scenario: s.id });
}
addEventListener("hashchange", go);
go();
