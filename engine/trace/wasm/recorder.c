// SPDX-License-Identifier: MIT
// The recorder: what user code compares, seen from outside the guest.
//
// The emulator calls insn(pc, word) before every user instruction (kernel/patches/unkernel/0003). This module works out
// from the word and the registers which values a decision depends on, and writes a record. It has a memory of its own; the
// guest's is imported as a second one, and only k8()..k64() touch that: they load (recorder.sh checks that the finished
// module has no store, copy or fill on it). So it can't change the guest.
//
// Built by recorder.sh: clang, then wasm-merge with peek.wat and wasm-opt. Written for one CPU.
#include <stdint.h>
#include <stddef.h>
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32; typedef uint64_t u64; typedef int64_t i64;
#define IMPORT(m, n) __attribute__((import_module(m), import_name(n)))
#define EXPORT(n) __attribute__((export_name(n)))

IMPORT("peek", "u32") u32 k32(u32 a);
IMPORT("peek", "u64") u64 k64(u32 a);
IMPORT("host", "flush") void host_flush(u32 at, u32 bytes);	// the buffer is full: take these records
// For system calls (src/calls.ts): the ends of a stay in user code, and reads of the counter register.
IMPORT("host", "enter") void host_enter(u32 x, u32 cpu, double icount);
IMPORT("host", "leave") void host_leave(double icount, u32 ev);
IMPORT("host", "counter") void host_counter(double pc, double value);

// ---- what a record says ----------------------------------------------------------------------------------------------

enum {	// how the two values were compared (byte 0 of meta)
	K_TASK = 0,	// not a comparison: from here on, thread a of process b, address space c
	K_SUB = 1,	// a - b (CMP, SUBS, CCMP)
	K_ADD = 2,	// a + b (CMN, ADDS, CCMN)
	K_AND = 3,	// a & b (TST, ANDS, BICS: b is what a was masked with)
	K_FP = 4,	// floating point, a and b as bits
	K_CARRY = 5,	// a + b + carry (ADCS), a - b - !carry (SBCS)
	K_FIXED = 6,	// the flags are a constant: an earlier CCMP's condition did not hold. a: NZCV
	K_ZERO = 7,	// a against 0 (CBZ, CBNZ)
	K_BIT = 8,	// one bit of a: b is its mask (TBZ, TBNZ)
	K_FLAGS = 9,	// where the flags came from was not seen: a is NZCV
	K_VEC = 10,	// AdvSIMD compare: a, b the low halves, c, d the high ones (b = d = 0: against zero)
	K_DIFF = 11,	// a ^ b or a - b into a register, no flags: memcmp and strcmp compare like this
	K_LOAD = 12,	// a: address, b: the value loaded, c: the index register (0: none), d: the second value of a pair
	K_JUMP = 13,	// BR, BLR: a is where to
	K_ARITH = 14,	// a op b, c the addend: division, high multiplication, multiply-add (a modulus or a hash hides here), AND
	K_CAS = 15,	// compare and swap: a expected, b found, c the new value
};
enum {	// what used the comparison (byte 1, low 4 bits)
	U_NONE = 0, U_BRANCH = 1, U_CBZ = 2, U_TBZ = 3, U_SELECT = 4, U_CCMP = 5, U_FSELECT = 6, U_FCCMP = 7,
};
enum {	// what to record (classes)
	C_BRANCH = 1, C_SELECT = 2, C_CCMP = 4, C_VEC = 8, C_DIFF = 16, C_LOAD = 32, C_JUMP = 64, C_ARITH = 128, C_CAS = 256,
};
// meta: byte 0 kind; byte 1 use | taken << 4 | width << 5 (log2 bytes, 7 for 16); byte 2 condition code; byte 3: 1 for K_DIFF by subtraction,
// for K_ARITH and K_VEC which one, for K_LOAD and K_CAS 1 if the value found went to XZR: then b isn't known (of a pair: d, with 2)
// d of a CCMP, FCCMP: the second value of the comparison that comes next in the chain, whether or not it is reached.
struct rec { u32 site, meta; u64 n, a, b, c, d; };

struct site {
	u64 key;		// module << 48 | offset; 0: free
	u32 inst, meta;		// the word; the meta of the last record (without `taken`)
	u64 seen, taken;	// times it retired, and with the condition true
	u64 kept, dropped;	// records written, and repeats left out: seen = kept + dropped
	// How near the other way was: the smallest |a - b| (or bits that differ) while it was not taken [0], and while it was [1].
	u64 near[2], na[2], nb[2];
};
struct range { u64 lo, hi, base; };	// base: module << 48 | offset of lo; only code that is wanted, sorted, without overlap
struct org { u64 a, b, pc, next; u32 kind, w, tid, pad; };	// where the flags came from; next: where the thread goes on

// ---- state -----------------------------------------------------------------------------------------------------------

extern u8 __heap_base;
static struct rec *buf; static u32 nbuf, cap;
static struct site *sites; static u32 site_mask, nsites;
static u64 *set; static u32 set_mask, nset;
#define NTASK 1024
static struct org task[NTASK];
static struct range *rg; static u32 nrg, crg;	// crg: room for so many

static u32 classes, distinct, limit, armed, regs;
static struct org f;			// of the thread that runs
static u32 tid, tgid, space, told;	// told: the stream says so already
static u64 n;				// instructions retired by the CPU before this one
static u64 lo, hi, base;		// the range last used
static u32 last_site; static u64 last_key;

static struct { u64 observed, records, dropped, outside, unknown_flags, wrong_way, gaps, set_full, runs, sites, lost, changed, unseen; } st;

// What waits for its instruction to retire.
static struct { u32 on, inst, use, kind, meta, more, unseen; u64 pc, n, key, a, b, c, d; u32 rt, rt2, lw, sx; u64 to; struct org f; u32 setf; } p;

static inline u64 X(u32 r) { return r == 31 ? 0 : k64(regs + 8 * r); }		// XZR forms
static inline u64 S(u32 r) { return k64(regs + 8 * r); }				// SP forms: slot 31 is SP
static inline u64 V(u32 r, u32 h) { return k64(regs + 288 + 16 * r + 8 * h); }
static inline u32 NZCV(void) { return k32(regs + 264) >> 28; }

static inline u32 bits(u32 i, u32 h, u32 l) { return i >> l & ((2u << (h - l)) - 1); }
static inline u64 mask(u32 sf) { return sf ? ~0ull : 0xffffffffull; }

static u32 holds(u32 cond, u32 f) {
	u32 N = f >> 3 & 1, Z = f >> 2 & 1, C = f >> 1 & 1, W = f & 1, r;
	switch (cond >> 1) {
	case 0: r = Z; break; case 1: r = C; break; case 2: r = N; break; case 3: r = W; break;
	case 4: r = C && !Z; break; case 5: r = N == W; break; case 6: r = N == W && !Z; break; default: return 1;
	}
	return cond & 1 ? !r : r;
}

// The flags that the comparison `o` gives, worked out here and not by the emulator. K_CARRY and K_FLAGS can't be checked.
static u32 flags_of(const struct org *o) {
	u32 s = o->w == 3 ? 63 : 31; u64 m = mask(o->w == 3), a = o->a & m, b = o->b & m, r;
	switch (o->kind) {
	case K_SUB: r = (a - b) & m; return (u32)(r >> s & 1) << 3 | (r == 0) << 2 | (a >= b) << 1 | (u32)(((a ^ b) & (a ^ r)) >> s & 1);
	case K_ADD: r = (a + b) & m; return (u32)(r >> s & 1) << 3 | (r == 0) << 2 | (r < a) << 1 | (u32)(((a ^ r) & (b ^ r)) >> s & 1);
	case K_AND: r = a & b; return (u32)(r >> s & 1) << 3 | (r == 0) << 2;
	case K_FP: {
		if (o->w == 3) { union { u64 u; double d; } x = { o->a }, y = { o->b }; return x.d < y.d ? 8 : x.d == y.d ? 6 : x.d > y.d ? 2 : 3; }
		union { u32 u; float d; } x = { (u32)o->a }, y = { (u32)o->b }; return x.d < y.d ? 8 : x.d == y.d ? 6 : x.d > y.d ? 2 : 3;
	}
	case K_FIXED: return (u32)o->a;
	}
	return 16;
}

static inline u64 mix(u64 h) { h ^= h >> 32; h *= 0xd6e8feb86659fd93ull; h ^= h >> 32; h *= 0xd6e8feb86659fd93ull; return h ^ h >> 32; }

static u32 site_of(u64 key, u32 inst) {
	if (key == last_key) return last_site;
	u32 i = (u32)mix(key) & site_mask;
	while (sites[i].key != key) {
		if (!sites[i].key) {
			// A quarter stays free, or each search would go through the whole table.
			if (nsites >= site_mask - (site_mask >> 2)) return ~0u;
			sites[i].key = key; sites[i].inst = inst; sites[i].near[0] = sites[i].near[1] = ~0ull; nsites++; st.sites++;
			break;
		}
		i = (i + 1) & site_mask;
	}
	last_key = key; last_site = i;
	return i;
}

static void put(u32 site, u32 meta, u64 at, u64 a, u64 b, u64 c, u64 d) {
	if (nbuf == cap) { host_flush((u32)(size_t)buf, nbuf * sizeof *buf); nbuf = 0; }
	buf[nbuf++] = (struct rec){ site, meta, at, a, b, c, d };
	st.records++;
}

// Is it a repeat? Same place, same way, same values (c of a branch is where it was compared, and counts too).
static u32 repeat(u64 key, u32 meta, u64 a, u64 b, u64 c, u64 d) {
	u64 h = mix(key ^ (u64)meta << 40); h = mix(h ^ a); h = mix(h + b); h = mix(h ^ c); h = mix(h + d); h |= !h;
	u32 i = (u32)h & set_mask;
	while (set[i]) { if (set[i] == h) return 1; i = (i + 1) & set_mask; }
	// Full: what can't be remembered is written again, never lost.
	if (nset >= set_mask - (set_mask >> 2)) { st.set_full++; return 0; }
	set[i] = h; nset++;
	return 0;
}

static u64 dist(u32 kind, u32 w, u64 a, u64 b) {
	u64 m = mask(w == 3);
	switch (kind) {
	case K_SUB: case K_CARRY: { u64 d = (a - b) & m, e = (b - a) & m; return d < e ? d : e; }	// signed or not
	case K_ADD: return (a + b) & m;
	case K_AND: case K_BIT: return (u64)__builtin_popcountll(a & b);
	case K_ZERO: return a & m;
	}
	return ~0ull;
}

static void emit(u64 key, u32 inst, u32 kind, u32 use, u32 taken, u32 w, u32 cond, u32 extra, u64 at, u64 a, u64 b, u64 c, u64 d) {
	u32 s = site_of(key, inst), meta = kind | (use | taken << 4 | w << 5) << 8 | cond << 16 | extra << 24;
	if (s == ~0u) { st.lost++; return; }
	struct site *t = sites + s;
	// The program wrote over its code, or mapped something else there: this isn't the instruction that the place in the file stands for.
	if (t->inst != inst) { st.changed++; return; }
	t->seen++; t->taken += taken; t->meta = meta & ~(1u << 12);
	u64 near = dist(kind, w, a, b);
	if (near < t->near[taken]) { t->near[taken] = near; t->na[taken] = a; t->nb[taken] = b; }
	if ((limit && t->kept >= limit) || (distinct && repeat(key, meta, a, b, c, kind == K_VEC || kind == K_LOAD ? d : 0))) { t->dropped++; st.dropped++; return; }
	t->kept++;
	if (!told) { told = 1; put(~0u, K_TASK, at, tid, tgid, space, 0); }
	put(s, meta, at, a, b, c, d);
}

// The instruction before this one retired: its record goes out, with what it loaded.
static void commit(void) {
	p.on = 0;
	if (p.setf) f = p.f;
	st.unseen += p.unseen;
	if (!p.kind) return;
	if (p.kind == K_LOAD) {
		p.b = p.lw > 3 ? V(p.rt, 0) : X(p.rt);
		p.d = p.lw > 3 ? (p.rt2 ? V(p.rt2 - 1, 0) : V(p.rt, 1)) : p.rt2 ? X(p.rt2 - 1) : 0;
		if (p.lw <= 3) p.more = (p.rt == 31) | (p.rt2 == 32) << 1;
	} else if (p.kind == K_CAS) { p.b = X(p.rt); p.more = p.rt == 31; }
	emit(p.key, p.inst, p.kind, p.use, p.meta & 1, p.meta >> 1 & 7, p.meta >> 4 & 15, p.more, p.n, p.a, p.b, p.c, p.d);
}

static u64 op2(u32 i, u32 sf) {	// the second operand of a shifted-register form
	u64 m = mask(sf), v = X(bits(i, 20, 16)) & m; u32 k = bits(i, 15, 10);
	if (k) switch (bits(i, 23, 22)) {
	case 0: v = v << k & m; break; case 1: v >>= k; break;
	case 2: v = (sf ? (u64)((i64)v >> k) : (u64)(u32)((int32_t)(u32)v >> k)); break;
	default: v = (v >> k | v << ((sf ? 64 : 32) - k)) & m;
	}
	return v;
}
static u64 opx(u32 i, u32 sf) {	// of an extended-register form
	u64 v = X(bits(i, 20, 16)); u32 k = bits(i, 12, 10);
	switch (bits(i, 15, 13)) {
	case 0: v = (u8)v; break; case 1: v = (u16)v; break; case 2: v = (u32)v; break;
	case 4: v = (u64)(i64)(int8_t)v; break; case 5: v = (u64)(i64)(int16_t)v; break; case 6: v = (u64)(i64)(int32_t)v; break;
	}
	return v << k & mask(sf);
}

static inline void setf(u32 kind, u32 w, u64 a, u64 b, u64 pc) { p.f = (struct org){ a, b, pc, 0, kind, w, tid, 0 }; p.setf = 1; }
// A record: only if the class is asked for and the code is.
static inline void note(u32 cls, u32 kind, u32 use, u32 taken, u32 w, u32 cond, u64 a, u64 b, u64 c, u64 d) {
	if (!(classes & cls) || !p.key) return;
	p.kind = kind; p.use = use; p.meta = taken | w << 1 | cond << 4; p.more = 0; p.a = a; p.b = b; p.c = c; p.d = d;
}

static u64 key_of(u64 pc) {
	if (pc - lo < hi - lo) return base ? base + (pc - lo) : 0;
	u32 l = 0, h = nrg;	// the first range that ends after pc
	while (l < h) { u32 m = (l + h) / 2; if (rg[m].hi <= pc) l = m + 1; else h = m; }
	if (l < nrg && pc >= rg[l].lo) { lo = rg[l].lo; hi = rg[l].hi; base = rg[l].base; return base + (pc - lo); }
	lo = l ? rg[l - 1].hi : 0; hi = l < nrg ? rg[l].lo : ~0ull; base = 0;	// between two: remembered too, or library code would search each time
	return 0;
}

// A decision on the flags: with the comparison that set them, if that is known and gives these flags.
static void by_flags(u32 cls, u32 use, u32 cond) {
	u32 now = NZCV(), taken = holds(cond, now), got = flags_of(&f);
	if (f.kind == K_CARRY && f.tid == tid) got = now;
	if (got == now && f.tid == tid) note(cls, f.kind, use, taken, f.w, cond, f.a, f.b, f.pc, 0);
	else { if (classes & cls && p.key) st.unknown_flags++; note(cls, K_FLAGS, use, taken, 0, cond, now, 0, 0, 0); }
}
// Where the comparison was, as module and offset, for a record's c.
static u64 pc_key(u64 pc) { u64 l = lo, h = hi, b = base, k = key_of(pc); lo = l; hi = h; base = b; return k; }

static void loads(u32 i, u64 pc);
static void fp(u32 i, u64 pc);
static void simd(u32 i);

EXPORT("kw_obs_insn") void insn(u64 pc, u32 i) {
	if (p.on) {
		// A branch must have gone the way its record says.
		if (p.to && p.to != pc) st.wrong_way++;
		commit();
	}
	st.observed++;
	n++;
	p.on = 1; p.kind = 0; p.setf = 0; p.to = 0; p.unseen = 0;
	p.inst = i; p.pc = pc; p.n = n - 1;
	p.key = key_of(pc);
	if (!p.key) st.outside++;
	u32 sf = i >> 31, w = 2 + sf;
	switch (i >> 25 & 15) {
	case 8: case 9:	// immediates
		if (bits(i, 28, 23) == 0x22 && i >> 29 & 1) {	// ADDS, SUBS (immediate)
			u64 b = bits(i, 21, 10); if (i >> 22 & 1) b <<= 12;
			setf(i >> 30 & 1 ? K_SUB : K_ADD, w, S(bits(i, 9, 5)) & mask(sf), b, pc);
		} else if (bits(i, 28, 23) == 0x24 && (bits(i, 30, 29) == 3 || (!bits(i, 30, 29) && classes & C_ARITH))) {	// ANDS, AND (immediate)
			u32 N = i >> 22 & 1, r = bits(i, 21, 16), s = bits(i, 15, 10);
			u32 len = 31 - __builtin_clz(N << 6 | (~s & 63)), e = 1u << len, lv = e - 1; s &= lv; r &= lv;
			u64 em = e == 64 ? ~0ull : (1ull << e) - 1, v = (2ull << s) - 1; if (s == 63) v = ~0ull;
			v = r ? (v >> r | v << (e - r)) & em : v;
			for (; e < 64; e *= 2) v |= v << e;
			u64 a = X(bits(i, 9, 5)) & mask(sf); v &= mask(sf);
			if (i >> 29 & 3) setf(K_AND, w, a, v, pc); else { note(C_ARITH, K_ARITH, U_NONE, 0, w, 0, a, v, 0, 0); p.more = 0x20; }
		}
		break;
	case 10: case 11: {	// branches
		u32 t = bits(i, 4, 0);
		if ((i & 0xff000010) == 0x54000000) {
			u32 cond = i & 15; by_flags(C_BRANCH, U_BRANCH, cond);
			i64 off = (int32_t)(i << 8) >> 13 << 2; p.to = holds(cond, NZCV()) ? pc + (u64)off : pc + 4;
		} else if ((i & 0x7e000000) == 0x34000000) {
			u64 a = X(t) & mask(sf); u32 taken = (a == 0) != (i >> 24 & 1);
			i64 off = (int32_t)(i << 8) >> 13 << 2; p.to = taken ? pc + (u64)off : pc + 4;
			note(C_BRANCH, K_ZERO, U_CBZ, taken, w, i >> 24 & 1, a, 0, 0, 0);
		} else if ((i & 0x7e000000) == 0x36000000) {
			u32 b = sf << 5 | bits(i, 23, 19); u64 a = X(t); u32 taken = (a >> b & 1) == (i >> 24 & 1);
			i64 off = (int32_t)(i << 13) >> 18 << 2; p.to = taken ? pc + (u64)off : pc + 4;
			note(C_BRANCH, K_BIT, U_TBZ, taken, 2 + sf, i >> 24 & 1, a, 1ull << b, 0, 0);
		} else if ((i & 0xffdffc1f) == 0xd61f0000) {	// BR, BLR
			u64 a = X(bits(i, 9, 5)); p.to = a;
			note(C_JUMP, K_JUMP, U_NONE, i >> 21 & 1, 3, 0, a, pc_key(a), 0, 0);
		} else if ((i & 0xffffffe0) == 0xd51b4200) setf(K_TASK, 0, 0, 0, pc);	// MSR NZCV: flags from anywhere, even if they equal the last comparison's
		break;
	}
	case 5: case 13: {	// registers
		u32 o = bits(i, 28, 21); u64 a = X(bits(i, 9, 5)) & mask(sf);
		if ((o & 0xf8) == 0x50) {	// logical, shifted
			u32 opc = bits(i, 30, 29), inv = i >> 21 & 1;
			if (opc == 3) { u64 b = op2(i, sf); setf(K_AND, w, a, (inv ? ~b : b) & mask(sf), pc); }
			else if (!opc && classes & C_ARITH) { u64 b = op2(i, sf); note(C_ARITH, K_ARITH, U_NONE, 0, w, 0, a, (inv ? ~b : b) & mask(sf), 0, 0); p.more = 0x20; }
			else if (opc == 2 && classes & C_DIFF) { u64 b = op2(i, sf); note(C_DIFF, K_DIFF, U_NONE, 0, w, 0, a, (inv ? ~b : b) & mask(sf), 0, 0); }
		} else if ((o & 0xf9) == 0x58) {	// add, subtract, shifted
			if (i >> 29 & 1) setf(i >> 30 & 1 ? K_SUB : K_ADD, w, a, op2(i, sf), pc);
			else if (i >> 30 & 1 && classes & C_DIFF) { note(C_DIFF, K_DIFF, U_NONE, 0, w, 0, a, op2(i, sf), 0, 0); p.more = 1; }
		} else if ((o & 0xf9) == 0x59) {	// extended
			if (i >> 29 & 1) setf(i >> 30 & 1 ? K_SUB : K_ADD, w, S(bits(i, 9, 5)) & mask(sf), opx(i, sf), pc);
		} else if (o == 0xd2) {	// CCMP, CCMN
			u32 cond = bits(i, 15, 12); u64 b = i >> 11 & 1 ? bits(i, 20, 16) : X(bits(i, 20, 16)) & mask(sf);
			u32 h = holds(cond, NZCV());
			by_flags(C_CCMP, U_CCMP, cond); p.d = b;	// what comes next in the chain, though it may not be looked at
			if (h) setf(i >> 30 & 1 ? K_SUB : K_ADD, w, a, b, pc); else setf(K_FIXED, w, i & 15, 0, pc);
		} else if (o == 0xd4) {	// CSEL and its kin
			by_flags(C_SELECT, U_SELECT, bits(i, 15, 12));
		} else if (o == 0xd0) {	// ADCS, SBCS
			if (i >> 29 & 1) setf(K_CARRY, w, a, X(bits(i, 20, 16)) & mask(sf), pc);
		} else if (classes & C_ARITH) {
			u64 b = X(bits(i, 20, 16)) & mask(sf);
			if (o == 0xd6 && !(i >> 30 & 1) && (bits(i, 15, 10) | 1) == 3) { note(C_ARITH, K_ARITH, U_NONE, 0, w, 0, a, b, 0, 0); p.more = bits(i, 15, 10); }	// 2 UDIV, 3 SDIV
			else if (o >> 3 == 0x1b) { u64 m = bits(i, 22, 21) == 1 ? 0xffffffff : ~0ull; note(C_ARITH, K_ARITH, U_NONE, 0, w, 0, a & m, b & m, X(bits(i, 14, 10)) & mask(sf), 0); p.more = 0x10 | bits(i, 23, 21) << 1 | (i >> 15 & 1); }	// MADD, SMULH, ...
		}
		break;
	}
	case 4: case 6: case 12: case 14: if (classes & (C_LOAD | C_CAS)) loads(i, pc); break;
	case 7: case 15: fp(i, pc); if (classes & C_VEC) simd(i); break;
	}
	if (p.use && p.kind >= K_SUB && p.kind <= K_FIXED) p.c = pc_key(p.c);
}

static void fp(u32 i, u64 pc) {
	if ((i & 0x5f200000) != 0x1e200000 || i >> 31) return;
	u32 ty = bits(i, 23, 22), w = ty == 1 ? 3 : 2; if (ty > 1) return;
	u64 m = mask(w == 3), a = V(bits(i, 9, 5), 0) & m, b = V(bits(i, 20, 16), 0) & m;
	switch (bits(i, 11, 10)) {
	case 0: if (bits(i, 15, 10) == 8 && !(i & 7)) setf(K_FP, w, a, i >> 3 & 1 ? 0 : b, pc); break;	// FCMP, FCMPE
	case 1: {	// FCCMP
		u32 cond = bits(i, 15, 12), h = holds(cond, NZCV());
		by_flags(C_CCMP, U_FCCMP, cond); p.d = b;
		if (h) setf(K_FP, w, a, b, pc); else setf(K_FIXED, w, i & 15, 0, pc);
		break;
	}
	case 3: by_flags(C_SELECT, U_FSELECT, bits(i, 15, 12)); break;	// FCSEL
	}
}

// CMEQ, CMGE, CMGT, CMHI, CMHS, CMTST, CMLE, CMLT and the FCM and FAC forms: vectors, and scalars
static void simd(u32 i) {
	if ((i & 0x50000000) == 0x10000000) return;	// scalar floating point
	if ((i & 0x8f200400) == 0x0e200400) {	// three the same
		u32 op = bits(i, 15, 11), U = i >> 29 & 1, sz = bits(i, 23, 22);
		if (op == 6 || op == 7 || op == 17 || op == 28 || (op == 29 && U)) {
			if (op == 28 && !U && sz >> 1) return;
			u32 n1 = bits(i, 9, 5), m1 = bits(i, 20, 16), q = i >> 30 & 1 && !(i >> 28 & 1);
			note(C_VEC, K_VEC, U_NONE, 0, q ? 7 : 3, 0, V(n1, 0), V(m1, 0), q ? V(n1, 1) : 0, q ? V(m1, 1) : 0);
			p.more = op << 1 | U;
		}
	} else if ((i & 0x8f3e0c00) == 0x0e200800) {	// two registers, against zero
		u32 op = bits(i, 16, 12), U = i >> 29 & 1, sz = bits(i, 23, 22);
		if (op == 8 || op == 9 || (op == 10 && !U) || (sz >> 1 && (op == 12 || op == 13 || (op == 14 && !U)))) {
			u32 n1 = bits(i, 9, 5), q = i >> 30 & 1 && !(i >> 28 & 1);
			note(C_VEC, K_VEC, U_NONE, 0, q ? 7 : 3, 0, V(n1, 0), 0, q ? V(n1, 1) : 0, 0);
			p.more = 0x80 | op << 1 | U;
		}
	}
}

static void load(u64 a, u64 index, u32 rt, u32 rt2, u32 size, u32 vec) {
	note(C_LOAD, K_LOAD, U_NONE, 0, size > 3 ? 7 : size, 0, a, 0, index, 0);
	p.rt = rt; p.rt2 = rt2; p.lw = vec ? 4 : size;
}
static void loads(u32 i, u64 pc) {
	u32 v = i >> 26 & 1, rt = bits(i, 4, 0), size = i >> 30; u64 rn = S(bits(i, 9, 5));
	if ((i & 0x3b000000) == 0x18000000) {	// literal
		if (v ? size < 3 : size < 3) load(pc + (u64)(i64)((int32_t)(i << 8) >> 13 << 2), 0, rt, 0, v ? size + 2 : size == 1 ? 3 : 2, v);
	} else if ((i & 0x3a000000) == 0x28000000) {	// pairs
		if (!(i >> 22 & 1)) return;
		u32 s = v ? size + 2 : size == 2 ? 3 : 2; i64 off = (i64)((int32_t)(i << 10) >> 25) << s;
		load(bits(i, 24, 23) == 1 ? rn : rn + (u64)off, 0, rt, 1 + bits(i, 14, 10), s, v);
	} else if ((i & 0x3a000000) == 0x38000000) {	// one register
		u32 opc = bits(i, 23, 22);
		if ((i & 0x07200c00) == 0x00200000) { load(rn, 0, rt, 0, size, 0); return; }	// LSE atomics: what was there before
		if (v) { if (!(opc & 1)) return; if (opc == 3) size = 4; } else if (!opc || (size == 3 && opc == 2)) return;	// stores, prefetch
		if (i >> 24 & 1) load(rn + ((u64)bits(i, 21, 10) << size), 0, rt, 0, size, v);
		else if (i >> 21 & 1) {
			if (bits(i, 11, 10) != 2) return;
			u64 x = X(bits(i, 20, 16)); u32 o = bits(i, 15, 13); if (o == 2) x = (u32)x; else if (o == 6) x = (u64)(i64)(int32_t)x;
			load(rn + (x << (i >> 12 & 1 ? size : 0)), x, rt, 0, size, v);
		} else load(bits(i, 11, 10) == 1 ? rn : rn + (u64)(i64)((int32_t)(i << 11) >> 23), 0, rt, 0, size, v);
	} else if ((i & 0x3f000000) == 0x08000000) {	// exclusive, ordered, CAS
		u32 o2 = i >> 23 & 1, L = i >> 22 & 1, o1 = i >> 21 & 1;
		if (o2 && o1) { u32 rs = bits(i, 20, 16); u64 m = size == 3 ? ~0ull : (1ull << (8 << size)) - 1; note(C_CAS, K_CAS, U_NONE, 0, size, 0, X(rs) & m, 0, X(rt) & m, rn); p.rt = rs; }
		else if (L && (size > 1 || !o1)) load(rn, 0, rt, o1 ? 1 + bits(i, 14, 10) : 0, size, 0);
		else if (o1 && size < 2 && p.key && classes & C_CAS) p.unseen = 1;	// CASP: two pairs don't fit a record
	} else if ((i & 0xbe400000) == 0x0c400000 && p.key && classes & C_LOAD) p.unseen = 1;	// LD1 to LD4: up to 64 bytes
}

// ---- the emulator's other two calls, and the host's ------------------------------------------------------------------

EXPORT("kw_obs_enter") u32 enter(u64 x, u64 cpu, u64 icount) {
	if (armed & 2) host_enter((u32)x, (u32)cpu, (double)icount);
	if (!(armed & 1)) return armed;
	regs = (u32)x; n = icount; p.on = 0; st.runs++;
	// Not where this thread left off: a signal, or the return from one, brought flags of its own.
	if (f.next != k64(regs + 256)) f.kind = K_TASK;
	return armed;
}
EXPORT("kw_obs_counter") void counter(u64 pc, u64 value) { if (armed & 2) host_counter((double)pc, (double)value); }
EXPORT("kw_obs_leave") void leave(u64 icount, u32 ev) {
	if (armed & 2) host_leave((double)icount, ev);
	if (!(armed & 1)) return;
	if (p.on) {
		if (icount == n) commit();
		else { p.on = 0; st.observed--; if (!p.key) st.outside--; n--; }	// it faulted or trapped, and will be seen again
	}
	if (icount != n) st.gaps++;
	f.next = k64(regs + 256); f.tid = tid;
}
// Which thread runs next. on: 1 its instructions, 2 its system calls, 3 both, 0 nothing.
EXPORT("task") void set_task(u32 t, u32 g, u32 sp, u32 on) {
	armed = on;
	if (t != tid || g != tgid || sp != space) {
		task[tid & (NTASK - 1)] = f;
		tid = t; tgid = g; space = sp; told = 0;
		f = task[t & (NTASK - 1)];	// if another thread was there since, its tid says so (by_flags)
	}
	// It runs unwatched now and may compare something else. That it comes back to the same place (f.next) wouldn't show it: a loop does.
	if (!(on & 1)) f.kind = K_TASK;
}
// Room for k ranges, to be filled in before the next instruction. 0: no memory.
EXPORT("ranges") struct range *ranges(u32 k) {
	if (k > crg) {
		u32 pages = (k * 2 * sizeof *rg + 65535) >> 16; size_t at = __builtin_wasm_memory_grow(0, pages);
		if (at == (size_t)-1) return 0;
		rg = (void *)(at << 16); crg = (pages << 16) / sizeof *rg;
	}
	nrg = k; lo = hi = base = 0; return rg;
}
EXPORT("config") void config(u32 c, u32 d, u32 l) { classes = c; distinct = d; limit = l; }
EXPORT("drain") void drain(void) { if (nbuf) host_flush((u32)(size_t)buf, nbuf * sizeof *buf); nbuf = 0; }
EXPORT("stats") void *stats(void) { return &st; }
EXPORT("sites") struct site *site_table(void) { return sites; }
EXPORT("forget") void forget(void) { for (u32 i = 0; i <= set_mask; i++) set[i] = 0; nset = 0; }
// Sizes as powers of two: records in the buffer, sites, remembered records. Returns the bytes needed.
EXPORT("init") u32 init(u32 lbuf, u32 lsite, u32 lset) {
	size_t at = ((size_t)&__heap_base + 63) & ~(size_t)63;
	buf = (void *)at; cap = 1u << lbuf; at += cap * sizeof *buf;
	sites = (void *)at; site_mask = (1u << lsite) - 1; at += ((size_t)site_mask + 1) * sizeof *sites;
	set = (void *)at; set_mask = (1u << lset) - 1; at += ((size_t)set_mask + 1) * 8;
	size_t have = __builtin_wasm_memory_size(0) << 16;
	if (at > have && __builtin_wasm_memory_grow(0, (at - have + 65535) >> 16) == (size_t)-1) return 0;
	tid = ~0u;
	return (u32)at;
}
