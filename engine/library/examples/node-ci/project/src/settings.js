import { readFile, rename, writeFile } from "node:fs/promises";
import ms from "ms";

/** Keeps the settings in a file. Whoever reads it meanwhile gets the old ones or the new ones, and never half of them. */
export async function save(file, settings) {
	await writeFile(`${file}.new`, JSON.stringify(settings));
	await rename(`${file}.new`, file);
}
export const load = async (file) => JSON.parse(await readFile(file, "utf8"));

/** "2 days" in milliseconds. */
export function duration(text) {
	const n = ms(text);
	if (n === undefined) throw new TypeError(`not a duration: ${text}`);
	return n;
}

/** Saves shortly after the last change, so that many changes in a row are written once. */
export function autosave(file, wait = 10) {
	let timer;
	return (settings) => { clearTimeout(timer); timer = setTimeout(() => save(file, settings), wait); };
}
