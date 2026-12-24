// SPDX-License-Identifier: MIT
// The host half of the guest CPU's JIT, for a deterministic machine.
//
// The CPU emulator inside the kernel (kwemu) translates hot guest code to small wasm modules and asks the host to compile
// them. What it translates, and at which guest instruction, follows from guest execution alone; the host's answers are the
// only way anything from outside could get in. So this host always gives the same ones:
//
// - compile() is synchronous and never declines. A module that doesn't compile is an exception, which ends the machine. The
//   contract would allow "failed, interpret that block", but then what an engine can't do today would show in the CPU's state.
// - caps() is a constant of the configuration, not a probe of the engine. An engine without SIMD can't stand in for one with
//   it: say `simd: false` on both sides to compare them.
// - Nothing is timed. When the engine tiers code up or collects freed modules can't be seen from the guest: a module holds no
//   state but its slot in the kernel's function table.
//
// Use: new DetJit({ memory }), add imports() to the "unkernel" imports, attach(instance.exports) after instantiating and
// before the first call. One per instance: a restored machine makes its own (the kernel asks for caps() again and starts
// with nothing compiled). Without WebAssembly.Module(bytes) (workerd) pass `off: true`: the same kernel then interprets.
import { Hash64 } from "./util.ts";


export interface JitOptions {
	/** The kernel's memory: 32-bit and not shared. */
	memory: any;
	/** Never compile: caps() is 0 and the kernel interprets everything. */
	off?: boolean;
	/** Let the kernel emit v128 code. Default true. Part of what makes two runs comparable, so never probed. */
	simd?: boolean;
	/** Called before each compile (tests, dumps). The bytes are a copy. */
	onModule?: (slot: number, bytes: Uint8Array) => void;
}

const CAP = { available: 1, mem32: 2, table: 16, simd: 32 } as const;

export class DetJit {
	readonly stats = { compiled: 0, freed: 0, live: 0, bytes: 0, capsCalls: 0 };
	/** Every call the kernel made here, in order, with the modules' contents. Equal in two runs: the same code was compiled. */
	readonly log = new Hash64(0x717);
	#o: JitOptions;
	#table: any = null;
	#big = false;
	/** slot -> the kernel's own stub, which goes back when the slot is freed. */
	#stubs = new Map<number, unknown>();

	constructor(o: JitOptions) { this.#o = o; }

	attach(exports: any): void {
		const t = exports.__indirect_function_table;
		if (!t) throw new Error("jit: the kernel exports no function table");
		this.#table = t;
		this.#big = typeof t.length === "bigint";
	}

	imports(): Record<string, unknown> {
		return {
			kw_host_jit_caps: () => this.caps(),
			kw_host_jit_compile: (ptr: bigint | number, len: bigint | number, slot: number) => this.compile(Number(ptr), Number(len), slot),
			kw_host_jit_free: (slot: number) => this.free(slot),
		};
	}

	caps(): number {
		this.stats.capsCalls++;
		if (this.#o.off) return 0;
		if (!this.#table) throw new Error("jit: attach() first");
		const c = CAP.available | CAP.mem32 | CAP.table | (this.#o.simd === false ? 0 : CAP.simd);
		this.log.u32(1).u32(c);
		return c;
	}

	compile(ptr: number, len: number, slot: number): number {
		const bytes = new Uint8Array(this.#o.memory.buffer, ptr, len).slice();
		this.log.u32(2).u32(slot).bytes(bytes);
		this.#o.onModule?.(slot, bytes);
		const at = this.#at(slot), stub = this.#table.get(at);
		if (typeof stub !== "function") throw new Error(`jit: slot ${slot} is empty`);
		const f = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { memory: this.#o.memory, table: this.#table } }).exports.f;
		this.#table.set(at, f);
		// The kernel may fill a slot again without freeing it (it forgets its slots when it sets the CPU up again).
		if (this.#stubs.has(slot)) this.stats.freed++; else this.#stubs.set(slot, stub);
		this.stats.compiled++;
		this.stats.bytes += len;
		this.stats.live = this.#stubs.size;
		return 0;
	}

	free(slot: number): void {
		this.log.u32(3).u32(slot);
		if (!this.#stubs.has(slot)) throw new Error(`jit: free of slot ${slot}, which holds no compiled code`);
		this.#table.set(this.#at(slot), this.#stubs.get(slot));
		this.#stubs.delete(slot);
		this.stats.freed++;
		this.stats.live = this.#stubs.size;
	}

	#at(slot: number): number | bigint { return this.#big ? BigInt(slot) : slot; }
}
