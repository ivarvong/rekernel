// SPDX-License-Identifier: MIT
// The built page, as far as Node can tell: its own files, its own script with a stand-in for the document (jsdom), and its worker in a thread that has lost
// what a browser hasn't. The engine is V8, as in Chrome. That isn't a browser: nothing here has a layout, a canvas or a phone's keyboard.
//   OUT: the folder that tools/build.ts made. JSDOM: the folder of the package jsdom, if it isn't installed here
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveObjectURL } from "node:buffer";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { Worker as Thread } from "node:worker_threads";

const out = resolve(process.env.OUT ?? "out"), { JSDOM } = await import(process.env.JSDOM ? join(resolve(process.env.JSDOM), "lib/api.js") : "jsdom");
/** A plain static server: it knows nothing of compressed files. */
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((q, r) => { const p = new URL(q.url!, "http://x").pathname; try { const b = readFileSync(join(out, "page", p === "/" ? "index.html" : p)); r.writeHead(200, { "content-type": types[extname(p === "/" ? "index.html" : p)] ?? "application/octet-stream", "content-length": b.length }).end(b); } catch { r.writeHead(404).end(); } });
await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
const threads: Thread[] = [];
after(() => { server.close(); for (const t of threads) void t.terminate(); });

const bare = (source: string, href: string): string => `
import { parentPort } from "node:worker_threads";
const heard = [];
globalThis.self = globalThis; globalThis.location = { href: ${JSON.stringify(href)} };
globalThis.addEventListener = (k, f) => { if (k === "message") heard.push(f); };
globalThis.postMessage = (x) => parentPort.postMessage(x);
parentPort.on("message", (data) => { for (const f of heard) f({ data }); });
for (const k of ["process", "Buffer", "global", "setImmediate", "clearImmediate", "require", "module"]) { const was = globalThis[k]; Object.defineProperty(globalThis, k, { get() { if (/^\\s*at .*node:/.test(new Error().stack.split("\\n")[2] ?? "")) return was; throw new Error("no browser has " + k); }, configurable: true }); }
await import(${JSON.stringify(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)});
parentPort.postMessage({ up: true });`;
class FakeWorker {
	onmessage: ((e: { data: unknown }) => void) | undefined; onerror: ((e: unknown) => void) | undefined; #t: Promise<Thread>;
	constructor(u: string | URL) {
		this.#t = (async () => {
			const s = String(u).startsWith("blob:") ? await resolveObjectURL(String(u))!.text() : await (await fetch(u)).text();
			const t = new Thread(new URL(`data:text/javascript,${encodeURIComponent(bare(s, String(u)))}`)); threads.push(t); this.#thread = t; if (this.#over) void t.terminate();
			t.on("error", (e) => this.onerror?.(e));
			await new Promise<void>((ok) => { t.on("message", (data: { up?: boolean }) => { if (data.up) ok(); else this.onmessage?.({ data }); }); });
			return t;
		})();
	}
	#thread: Thread | undefined; #over = false;
	terminate(): void { this.#over = true; void this.#thread?.terminate(); }
	postMessage(x: unknown): void { void this.#t.then((t) => t.postMessage(x)); }
}
/** A page of its own, in this process. Only one can be there at a time, since its script finds the document as a global. */
let n = 0;
async function open(html: string, url: string) {
	const dom = new JSDOM(html.replace(/<script type="module">[^]*<\/script>/, ""), { url, pretendToBeVisual: true }), w = dom.window, errors: unknown[] = [];
	w.HTMLDialogElement.prototype.showModal ??= function (this: { open: boolean }) { this.open = true; }; w.HTMLDialogElement.prototype.close ??= function (this: { open: boolean }) { this.open = false; };
	w.HTMLCanvasElement.prototype.getContext = () => null; w.Element.prototype.scrollIntoView = () => {}; w.matchMedia ??= () => ({ addEventListener() {} });
	for (const [k, v] of Object.entries({ document: w.document, location: w.location, history: w.history, Worker: FakeWorker, self: w, addEventListener: w.addEventListener.bind(w), matchMedia: w.matchMedia.bind(w), getSelection: () => "", devicePixelRatio: 2, getComputedStyle: w.getComputedStyle.bind(w) })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
	w.HTMLElement.prototype.focus ??= () => {};
	const code = /<script type="module">([^]*)<\/script>/.exec(html)?.[1] ?? readFileSync(join(out, "page/page.js"), "utf8");
	await import(`data:text/javascript;base64,${Buffer.from(`${code.replaceAll("<\\/script", "</script")}\n//${n++}`).toString("base64")}`).catch((e) => errors.push(e));
	const $ = (id: string): any => w.document.getElementById(id), text = (id: string): string => $(id).textContent;
	const until = async (f: () => boolean, what: string): Promise<void> => { for (let i = 0; !f(); i++) { if (errors.length) throw errors[0]; if (i > 500) throw new Error(`waited in vain for ${what}. Note: ${text("note")} Verdict: ${text("verdict")} Screen: ${text("screen").slice(-300)}`); await new Promise((r) => setTimeout(r, 50)); } };
	const click = (id: string): void => $(id).click(), choose = (id: string, v: string): void => { $(id).value = v; $(id).dispatchEvent(new w.Event("change")); };
	return { w, $, text, until, click, choose };
}
type Opened = Awaited<ReturnType<typeof open>>;
async function first(p: Opened): Promise<void> {
	await p.until(() => /confirmed \d+/.test(p.text("screen")), "orders on the screen");
	p.choose("pace", "0");
	await p.until(() => Number(/(\d+) confirmed/.exec(p.text("verdict"))?.[1]) > 40, "40 orders");
	assert.match(p.text("rows"), /sqlite3\[\d+\] pwrite64\(\/data\/shop\.db-wal/);
	p.click("power");
	await p.until(() => /are gone/.test(p.text("verdict")), "the loss");
	p.$("views").querySelector("[data-view=profile]").click();
	await p.until(() => p.$("flame").querySelectorAll("button").length > 5, "a profile");
	assert.match(p.text("about-profile"), /million instructions/);
	p.click("again");
	await p.until(() => /^Ran it again in .* with the same result/.test(p.text("note")), "the same run");
	[...p.$("moments").children].at(-1).click();
	await p.until(() => /All memory and disks are the same as then, state [0-9a-f]{16}\./.test(p.text("note")), "the state from before");
	await p.until(() => /No power cut yet/.test(p.text("verdict")), "a run without the cut");
	assert.equal(p.text("play"), "Play");
}
test("the page from a static server: orders, a power cut, the loss, the profile, the same run again, and back", { timeout: 60_000 }, async () => {
	const p = await open(readFileSync(join(out, "page/index.html"), "utf8"), base);
	await first(p);
	p.click("share");
	await p.until(() => p.$("sharing").open, "the shared run");
	const link = p.$("shared").value as string;
	console.log(link.slice(0, 120), link.length);
	// Another reader opens it. A shell answers there too.
	const q = await open(readFileSync(join(out, "page/index.html"), "utf8"), `${base}#run-${/[\w-]+$/.exec(link)![0].replace(/^run-/, "")}`);
	await q.until(() => /This is the shared run/.test(q.text("note")), "the shared run, made again");
	assert.equal(q.text("time"), p.text("time"));
});
test("the page as one file, and a shell", { timeout: 60_000 }, async () => {
	const p = await open(readFileSync(join(out, "rekernel-panel.html"), "utf8"), "http://localhost/#shell");
	await p.until(() => /# /.test(p.text("screen")), "a prompt");
	assert.equal(p.$("line").hidden, false);
	p.$("command").value = "echo $((6 * 7)); uname -m"; p.$("line").dispatchEvent(new p.w.Event("submit", { cancelable: true }));
	await p.until(() => /\n42\naarch64\n/.test(p.text("screen")), "42");
	for (const key of ["l", "s", " ", "/", "d", "Backspace", "u", "Enter"]) p.$("screen").dispatchEvent(new p.w.KeyboardEvent("keydown", { key, cancelable: true }));
	await p.until(() => /# ls \/u\n/.test(p.text("screen")), "keys one by one");
	assert.match(p.text("rows"), /busybox/);
});

test("the licences are in both, a run that never ends can be left, and the focus stays on a slider", { timeout: 60_000 }, async () => {
	const one = readFileSync(join(out, "rekernel-panel.html"), "utf8"), notices = readFileSync(join(out, "page/NOTICES.txt"), "utf8");
	for (const x of ["GNU GENERAL PUBLIC LICENSE", "rekernel-kernel-7.3.4-1-source.tar.zst", "Pooya Parsa", "Rich Felker", "Laurent Bercot", "Valkey contributors|Valkey", "Lua.org", "Georges Menie", "yinqiwen", "Twitter", "Apache License", "Ivar Vong"]) { assert.match(notices, new RegExp(x), x); assert.match(one, new RegExp(x), x); }
	assert.match(readFileSync(join(out, "page/index.html"), "utf8"), /href="NOTICES.txt"/);
	// A day of a machine that idles, and says that it ends in a state that it doesn't.
	const p = await open(one, "http://localhost/#race");
	await p.until(() => /round/.test(p.text("verdict")), "a round");
	p.$("slider-interrupts").focus(); p.$("slider-interrupts").value = "2"; p.$("slider-interrupts").dispatchEvent(new p.w.Event("change"));
	await p.until(() => /50 times/.test(p.text("sliders")) && p.$("moments").children.length === 1, "interruptions");
	assert.equal(p.w.document.activeElement.id, "slider-interrupts");
	p.click("share");
	await p.until(() => p.$("shared").value, "the text");
	const { inflateRawSync, deflateRawSync } = await import("node:zlib"), s = JSON.parse(String(inflateRawSync(Buffer.from(p.$("shared").value.replace(/^.*#run-/, ""), "base64url"))));
	s.recipe.t = 8e13; s.recipe.steps = [];
	p.$("pasted").value = deflateRawSync(JSON.stringify(s)).toString("base64url"); p.click("open");
	await p.until(() => /Running it again, \d+%/.test(p.text("note")), "the start of something endless");
	assert.equal(p.text("play"), "Stop");
	p.choose("scenario", "sqlite");
	await p.until(() => /confirmed \d+/.test(p.text("screen")), "another scenario");
	assert.equal(p.w.location.hash, "#sqlite");
});
test("a browser that can't run it says so", async () => {
	const was = Object.getOwnPropertyDescriptor(WebAssembly, "Suspending")!;
	Object.defineProperty(WebAssembly, "Suspending", { value: undefined, configurable: true });
	try { const p = await open(readFileSync(join(out, "page/index.html"), "utf8"), base); await p.until(() => /can't run the page. It needs Chrome/.test(p.text("note")), "a reason"); assert.ok(p.$("play").disabled); } finally { Object.defineProperty(WebAssembly, "Suspending", was); }
});
