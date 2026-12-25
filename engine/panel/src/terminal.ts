// SPDX-License-Identifier: MIT
// What a plain terminal makes of its bytes: lines, with carriage returns, backspaces and the few sequences that a shell's line editor uses. No colors, no cursor addressing.
export class Screen {
	#lines: string[] = [""]; #x = 0; #rest = "";
	clear(): void { this.#lines = [""]; this.#x = 0; this.#rest = ""; }
	get text(): string { return this.#lines.join("\n"); }
	/** The column of the cursor in the last line. */ get x(): number { return this.#x; }
	put(s: string): void {
		s = this.#rest + s; this.#rest = "";
		for (let i = 0; i < s.length; i++) {
			const c = s[i]!, n = this.#lines.length - 1, line = this.#lines[n]!;
			if (c === "\x1b") {
				const m = /^\x1b(\[([0-9;?]*)([A-Za-z])|[^[])/.exec(s.slice(i, i + 32));
				if (!m) { if (s.length - i < 32) { this.#rest = s.slice(i); return; } continue; }
				i += m[0].length - 1;
				const k = Number(m[2]) || 0;
				if (m[3] === "K") this.#lines[n] = k === 0 ? line.slice(0, this.#x) : ""; else if (m[3] === "J") { if (k === 2) this.clear(); else this.#lines[n] = line.slice(0, this.#x); }
				else if (m[3] === "D") this.#x = Math.max(0, this.#x - (k || 1)); else if (m[3] === "C") this.#x += k || 1; else if (m[3] === "H") this.clear();
			} else if (c === "\r") this.#x = 0;
			else if (c === "\n") { this.#lines.push(""); this.#x = 0; if (this.#lines.length > 1200) this.#lines.splice(0, 200); }
			else if (c === "\b") this.#x = Math.max(0, this.#x - 1);
			else if (c === "\t") { const to = (this.#x | 7) + 1; this.#lines[n] = line.padEnd(to); this.#x = to; }
			else if (c >= " ") { this.#lines[n] = line.padEnd(this.#x).slice(0, this.#x) + c + line.slice(this.#x + 1); this.#x++; }
		}
	}
}
/** What a key sends, or undefined if the text field takes it. */
export function keysOf(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): string | undefined {
	if (e.metaKey || e.altKey) return undefined;
	if (e.ctrlKey) return /^[a-z]$/i.test(e.key) && !/^v$/i.test(e.key) ? String.fromCharCode(e.key.toUpperCase().charCodeAt(0) - 64) : undefined;
	return { Enter: "\r", Backspace: "\x7f", Tab: "\t", Escape: "\x1b", ArrowUp: "\x1b[A", ArrowDown: "\x1b[B", ArrowRight: "\x1b[C", ArrowLeft: "\x1b[D", Home: "\x1b[H", End: "\x1b[F", Delete: "\x1b[3~" }[e.key];
}
