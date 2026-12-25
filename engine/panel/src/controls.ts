// SPDX-License-Identifier: MIT
// What the page can do to the world: the sliders. A control is a line here and a field of Conditions. Rules for system calls would be a section of their
// own, as the buttons for power and network are.
import type { Conditions } from "./protocol.ts";

export interface Slider { name: keyof Conditions; label: string; /** The steps of the slider. */ steps: number[]; say(n: number): string; /** What the world needs for it to do anything. */ needs?: "disk" | "network" }
const percent = (n: number): string => (n ? `${n}%` : "off");
export const SLIDERS: Slider[] = [
	{ name: "interrupts", label: "Interrupt programs", steps: [0, 10, 50, 200, 500, 1000], say: (n) => (n ? `${n} times a second` : "off") },
	{ name: "diskErrors", label: "Failed disk requests", steps: [0, 1, 5, 20, 50, 100], say: percent, needs: "disk" },
	{ name: "slowDisk", label: "Slow disk requests", steps: [0, 1, 5, 20, 50, 100], say: percent, needs: "disk" },
	{ name: "lossThere", label: "Lost requests", steps: [0, 1, 5, 10, 20, 30, 50], say: percent, needs: "network" },
	{ name: "lossBack", label: "Lost answers", steps: [0, 1, 5, 10, 20, 30, 50], say: percent, needs: "network" },
	{ name: "latency", label: "Network latency", steps: [0.2, 1, 5, 20, 80], say: (n) => `${n} ms`, needs: "network" },
];
export const PACES: { pace: number; label: string }[] = [{ pace: 0.005, label: "1/200" }, { pace: 0.02, label: "1/50" }, { pace: 0.05, label: "1/20" }, { pace: 0.1, label: "1/10" }, { pace: 0.5, label: "1/2" }, { pace: 1, label: "up to real time" }, { pace: 0, label: "no limit" }];
