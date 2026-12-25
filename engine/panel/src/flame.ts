// SPDX-License-Identifier: MIT
// A profile as a flame graph, the outermost function on top.
interface Node { name: string; n: number; below: Map<string, Node> }
const node = (name: string): Node => ({ name, n: 0, below: new Map() });
/** From folded stacks. A function without a name shows as its file in brackets, and a row of them would say nothing more than one. */
export function tree(folded: string): Node {
	const root = node("all");
	for (const l of folded.split("\n")) {
		const at = l.lastIndexOf(" "), n = Number(l.slice(at + 1));
		if (!n) continue;
		let here = root; root.n += n;
		for (const name of l.slice(0, at).split(";")) {
			if (name === here.name && name.startsWith("[")) continue;
			let next = here.below.get(name);
			if (!next) here.below.set(name, (next = node(name)));
			next.n += n; here = next;
		}
	}
	return root;
}
export class Flame {
	#el: HTMLElement; #folded = ""; #path: string[] = [];
	constructor(el: HTMLElement) { this.#el = el; el.addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest("button"); if (b) { this.#path = JSON.parse(b.dataset.path!) as string[]; this.show(this.#folded); } }); }
	clear(): void { this.#path = []; this.#folded = ""; this.#el.replaceChildren(); }
	/** Answers how many samples there are. */
	show(folded: string): number {
		this.#folded = folded;
		const root = tree(folded);
		let from = root;
		const path: string[] = [];
		for (const p of this.#path) { const x = from.below.get(p); if (!x) break; from = x; path.push(p); }
		const rows: HTMLElement[] = [];
		const put = (depth: number, x: Node, left: number, wide: number, path: string[]): void => {
			let r = rows[depth];
			if (!r) { r = document.createElement("div"); r.className = "r"; rows[depth] = r; }
			const b = document.createElement("button"), share = (100 * x.n) / root.n;
			b.type = "button"; b.textContent = x.name; b.title = `${x.name}: ${share.toFixed(1)}% of the instructions`; b.dataset.path = JSON.stringify(path);
			// A color that stays with the name.
			let h = 0; for (const c of x.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
			b.style.cssText = `left:${left}%;width:${wide}%;background:${x.name.startsWith("[") ? "#b9bcc2" : `hsl(${16 + (h % 34)} 95% ${62 + (h >> 8) % 14}%)`}`;
			r.append(b);
		};
		const walk = (x: Node, depth: number, left: number, wide: number, path: string[]): void => {
			if (depth > 40) return;
			let at = left;
			for (const y of [...x.below.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) { const w = (wide * y.n) / x.n; if (w > 0.35) { put(depth, y, at, w, [...path, y.name]); walk(y, depth + 1, at, w, [...path, y.name]); } at += w; }
		};
		if (root.n) {
			// The way back out, one step for each row above.
			let up = root; put(0, root, 0, 100, []);
			for (const [i, p] of path.entries()) { up = up.below.get(p)!; put(i + 1, up, 0, 100, path.slice(0, i + 1)); }
			walk(from, path.length + 1, 0, 100, path);
		}
		this.#el.replaceChildren(...rows);
		return root.n;
	}
}
