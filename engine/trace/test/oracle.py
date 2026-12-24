#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The same records, made another way: QEMU runs the program and prints every register before every instruction, Capstone says
what the instruction is, and this works out what it compared. Shares no code with the recorder or with unkernel's emulator.

  oracle.py PROGRAM [ARG...] > records     one line each: file-offset kind use taken bits a b c d (hex)
"""
import os, re, struct, subprocess, sys
import capstone as cs
from capstone import arm64 as A

prog = sys.argv[1]
elf = open(prog, "rb").read()
phoff, phn = struct.unpack_from("<Q", elf, 32)[0], struct.unpack_from("<H", elf, 56)[0]
segs = [struct.unpack_from("<IIQQQQQQ", elf, phoff + 56 * i) for i in range(phn)]
segs = [(s[3], s[3] + s[5], s[2]) for s in segs if s[0] == 1 and s[1] & 1]  # vaddr, end, file offset
off = lambda va: next((va - a + o for a, b, o in segs if a <= va < b), None)
md = cs.Cs(cs.CS_ARCH_ARM64, cs.CS_MODE_ARM); md.detail = True
M = lambda bits: (1 << bits) - 1

def holds(cc, f):
    n, z, c, v = f >> 3 & 1, f >> 2 & 1, f >> 1 & 1, f & 1
    return int({"eq": z, "ne": not z, "hs": c, "cs": c, "lo": not c, "cc": not c, "mi": n, "pl": not n, "vs": v, "vc": not v, "hi": c and not z,
                "ls": not (c and not z), "ge": n == v, "lt": n != v, "gt": not z and n == v, "le": z or n != v, "al": 1, "nv": 1}[cc])
CC = {A.ARM64_CC_EQ: "eq", A.ARM64_CC_NE: "ne", A.ARM64_CC_HS: "hs", A.ARM64_CC_LO: "lo", A.ARM64_CC_MI: "mi", A.ARM64_CC_PL: "pl", A.ARM64_CC_VS: "vs", A.ARM64_CC_VC: "vc",
      A.ARM64_CC_HI: "hi", A.ARM64_CC_LS: "ls", A.ARM64_CC_GE: "ge", A.ARM64_CC_LT: "lt", A.ARM64_CC_GT: "gt", A.ARM64_CC_LE: "le", A.ARM64_CC_AL: "al", A.ARM64_CC_NV: "nv"}
FLIP = {"eq": "ne", "hs": "lo", "mi": "pl", "vs": "vc", "hi": "ls", "ge": "lt", "gt": "le"}; FLIP |= {b: a for a, b in FLIP.items()}

class St:
    __slots__ = ("pc", "x", "sp", "f", "v")

def states(args):
    # A CPU with the machine's features (NEON, LSE atomics) and without SVE, so that QEMU prints 128-bit registers.
    r, w = os.pipe()
    p = subprocess.Popen(["qemu-aarch64", "-cpu", "neoverse-n1", "-one-insn-per-tb", "-d", "cpu,fpu,nochain", "-D", f"/dev/fd/{w}", prog, *args], pass_fds=[w], stdout=subprocess.PIPE)
    os.close(w); s = None
    reg = re.compile(r"X(\d\d)=([0-9a-f]{16})"); q = re.compile(r"Q(\d\d)=([0-9a-f]{16}):([0-9a-f]{16})")
    for line in os.fdopen(r):
        if line.startswith(" PC="):
            if s: yield s
            s = St(); s.pc = int(line[4:20], 16); s.x = [0] * 31; s.v = [0] * 32; s.sp = s.f = 0
        if line[0] in " X":
            for n, v in reg.findall(line): s.x[int(n)] = int(v, 16)
            k = line.find(" SP=")
            if k >= 0: s.sp = int(line[k + 4:k + 20], 16)
        elif line.startswith("PSTATE="): s.f = int(line[7:15], 16) >> 28
        elif line.startswith("Q"):
            for n, hi, lo in q.findall(line): s.v[int(n)] = int(hi, 16) << 64 | int(lo, 16)
    if s: yield s
    sys.stderr.write(p.stdout.read().decode()); p.wait()

X0, W0 = A.ARM64_REG_X0, A.ARM64_REG_W0
def rn(i, r):
    """(class, number, bits) of a Capstone register."""
    n = i.reg_name(r)
    if n in ("sp", "wsp"): return "sp", 31, 64 if n == "sp" else 32
    if n in ("xzr", "wzr"): return "z", 31, 64 if n[0] == "x" else 32
    n = {"fp": "x29", "lr": "x30"}.get(n, n)
    return {"x": "x", "w": "x"}.get(n[0], "v"), int(n[1:]), {"x": 64, "w": 32, "b": 8, "h": 16, "s": 32, "d": 64, "q": 128, "v": 128}[n[0]]
def get(s, r):
    k, n, b = r
    return (0 if k == "z" else s.sp if k == "sp" else s.x[n] if k == "x" else s.v[n]) & M(b)
def sx(v, b): return v - (1 << b) if v >> (b - 1) & 1 else v

def value(i, s, o, bits):
    """An operand with its shift or extension."""
    if o.type == A.ARM64_OP_IMM:
        v = o.imm & M(bits)
        return v << o.shift.value & M(bits) if o.shift.type == A.ARM64_SFT_LSL else v
    if o.type == A.ARM64_OP_FP: return struct.unpack("<Q", struct.pack("<d", o.fp))[0] if bits == 64 else struct.unpack("<I", struct.pack("<f", o.fp))[0]
    r = rn(i, o.reg); v = get(s, r) if r[0] != "x" else s.x[r[1]] & M(bits)
    e = {A.ARM64_EXT_UXTB: (8, 0), A.ARM64_EXT_UXTH: (16, 0), A.ARM64_EXT_UXTW: (32, 0), A.ARM64_EXT_UXTX: (64, 0), A.ARM64_EXT_SXTB: (8, 1), A.ARM64_EXT_SXTH: (16, 1), A.ARM64_EXT_SXTW: (32, 1), A.ARM64_EXT_SXTX: (64, 1)}.get(o.ext)
    if e: v &= M(e[0]); v = sx(v, e[0]) & M(bits) if e[1] else v
    k, n = o.shift.type, o.shift.value
    if k == A.ARM64_SFT_LSL: v = v << n & M(bits)
    elif k == A.ARM64_SFT_LSR: v >>= n
    elif k == A.ARM64_SFT_ASR: v = sx(v, bits) >> n & M(bits)
    elif k == A.ARM64_SFT_ROR: v = (v >> n | v << (bits - n)) & M(bits)
    return v

cache = {}
org = None   # (kind, bits, a, b, offset of the comparison)
out = sys.stdout
def say(o, kind, use, taken, bits, a, b, c=0, d=0): out.write(f"{o:x} {kind} {use or '-'} {taken} {bits} {a:x} {b:x} {c:x} {d:x}\n")

def flags(cc_name, i, s, o, use, nxt=0):
    t = holds(cc_name, s.f)
    if org is None: say(o, "flags", use, t, 8, s.f, 0, 0, nxt)
    else: say(o, org[0], use, t, org[1], org[2], org[3], org[4] or 0, nxt)

VEC = {"cmeq", "cmgt", "cmge", "cmhi", "cmhs", "cmtst", "cmle", "cmlt", "fcmeq", "fcmgt", "fcmge", "fcmle", "fcmlt", "facge", "facgt"}
LSE = re.compile(r"(ld|st)(add|clr|eor|set|smax|smin|umax|umin)(a|l|al)?[bh]?$|swp(a|l|al)?[bh]?$")
def step(s, nx):
    global org
    o = off(s.pc)
    if o is None: return
    i = cache.get(s.pc)
    if i is None:
        i = cache[s.pc] = next(md.disasm(elf[o:o + 4], s.pc), None)
        if i is None: return
    m, op = i.mnemonic, i.operands
    bits = lambda k=0: rn(i, op[k].reg)[2]
    cc = CC.get(i.cc)
    if m.startswith("b."): flags(m[2:], i, s, o, "branch")
    elif m in ("cbz", "cbnz"):
        a = get(s, rn(i, op[0].reg)); say(o, "zero", "cbz", int((a == 0) == (m == "cbz")), bits(), a, 0)
    elif m in ("tbz", "tbnz"):
        r = rn(i, op[0].reg); a = 0 if r[0] == "z" else s.x[r[1]]; n = op[1].imm; say(o, "bit", "tbz", int((a >> n & 1) == (m == "tbnz")), 64 if n > 31 else 32, a, 1 << n)
    elif m in ("br", "blr"): a = get(s, rn(i, op[0].reg)); say(o, "jump", "", 0, 64, a, off(a) or 0)
    elif m in ("cmp", "subs", "negs", "cmn", "adds", "tst", "ands", "bics"):
        b = bits(); k = "add" if m in ("cmn", "adds") else "and" if m in ("tst", "ands", "bics") else "sub"
        if m in ("cmp", "cmn", "tst"): x, y = value(i, s, op[0], b), op[1]
        elif m == "negs": x, y = 0, op[1]
        else: x, y = value(i, s, op[1], b), op[2]
        y = value(i, s, y, b)
        org = (k, b, x, ~y & M(b) if m == "bics" else y, o)
    elif m in ("adcs", "sbcs", "ngcs"):
        b = bits(); x = 0 if m == "ngcs" else value(i, s, op[1], b); org = ("carry", b, x, value(i, s, op[-1], b), o)
    elif m in ("ccmp", "ccmn", "fccmp", "fccmpe"):
        b = bits(); flags(cc, i, s, o, "fccmp" if m[0] == "f" else "ccmp", value(i, s, op[1], b))
        org = (("fp" if m[0] == "f" else "sub" if m == "ccmp" else "add"), b, value(i, s, op[0], b), value(i, s, op[1], b), o) if holds(cc, s.f) else ("fixed", b, op[2].imm, 0, o)
    elif m in ("fcmp", "fcmpe"): b = bits(); org = ("fp", b, value(i, s, op[0], b), value(i, s, op[1], b), o)
    elif m in ("csel", "csinc", "csinv", "csneg", "fcsel"): flags(cc, i, s, o, "fselect" if m[0] == "f" else "select")
    elif m in ("cset", "csetm", "cinc", "cinv", "cneg"):
        if rn(i, op[0].reg)[0] != "z": flags(FLIP[i.op_str.split(",")[-1].strip().replace("cs", "hs").replace("cc", "lo")], i, s, o, "select")   # an alias with the condition turned round
    elif m in VEC and op[0].type == A.ARM64_OP_REG:
        q = op[0].vas in (A.ARM64_VAS_16B, A.ARM64_VAS_8H, A.ARM64_VAS_4S, A.ARM64_VAS_2D); w = 128 if q else 64
        a = s.v[rn(i, op[1].reg)[1]]; b = s.v[rn(i, op[2].reg)[1]] if op[2].type == A.ARM64_OP_REG else 0
        if op[2].type == A.ARM64_OP_REG and m in ("cmle", "cmlt", "fcmle", "fcmlt"): a, b = b, a
        h = M(64); say(o, "vec", "", 0, 1024 if q else 64, a & h, b & h, a >> 64 if q else 0, b >> 64 if q else 0)
    elif m in ("eor", "eon", "sub", "neg") and len(op) >= 2 and op[-1].type == A.ARM64_OP_REG and op[0].vas == 0 and op[-1].ext == 0 and rn(i, op[0].reg)[0] == "x":
        b = bits(); y = value(i, s, op[-1], b); say(o, "diff", "", 0, b, 0 if m == "neg" else value(i, s, op[1], b), ~y & M(b) if m == "eon" else y)
    elif m.startswith("cas") and not m.startswith("casp") and nx:
        r = rn(i, op[0].reg); b = {"b": 8, "h": 16}.get(m[-1], r[2]); t = rn(i, op[1].reg)
        say(o, "cas", "", 0, b, get(s, r) & M(b), 0 if r[0] == "z" else nx.x[r[1]], get(s, t) & M(b), get(s, rn(i, op[2].mem.base)))
    elif m in ("and", "bic") and op[0].vas == 0 and rn(i, op[0].reg)[0] in ("x", "sp", "z"): b = bits(); y = value(i, s, op[2], b); say(o, "arith", "", 0, b, value(i, s, op[1], b), ~y & M(b) if m == "bic" else y)
    elif m in ("udiv", "sdiv"): b = bits(); say(o, "arith", "", 0, b, value(i, s, op[1], b), value(i, s, op[2], b))
    elif m in ("mul", "madd", "msub", "mneg", "umulh", "smulh", "umull", "smull", "umaddl", "smaddl", "umsubl", "smsubl", "umnegl", "smnegl"):
        b = bits(); n = 32 if m[1:] in ("mull", "maddl", "msubl", "mnegl") else b; say(o, "arith", "", 0, b, value(i, s, op[1], n), value(i, s, op[2], n), value(i, s, op[3], b) if len(op) > 3 else 0)
    elif LSE.match(m) and nx:  # the old value; an st... throws it away
        t = 0 if m[:2] == "st" else get(nx, rn(i, op[1].reg)); say(o, "load", "", 0, 0, get(s, rn(i, op[-1].mem.base)), t)
    elif m.startswith("ld") and nx and not m.startswith("ld1") and any(x.type == A.ARM64_OP_MEM for x in op):
        regs = [rn(i, x.reg) for x in op if x.type == A.ARM64_OP_REG]; mem = next(x for x in op if x.type == A.ARM64_OP_MEM)
        base = get(s, rn(i, mem.mem.base)); idx = 0
        if mem.mem.index:
            r = rn(i, mem.mem.index); idx = s.x[r[1]] if r[0] == "x" else 0
            if mem.ext in (A.ARM64_EXT_UXTW,): idx &= M(32)
            elif mem.ext == A.ARM64_EXT_SXTW: idx = sx(idx & M(32), 32) & M(64)
        n = mem.shift.value if mem.shift.type else 0
        a = base + (idx << n) + mem.mem.disp & M(64)
        g = lambda r: 0 if r[0] == "z" else (nx.x[r[1]] if r[0] == "x" else nx.v[r[1]] & M(64))
        say(o, "load", "", 0, 0, a, g(regs[0]), idx, g(regs[1]) if len(regs) > 1 else (nx.v[regs[0][1]] >> 64 if regs[0][0] == "v" else 0))

prev = None
for s in states(sys.argv[2:]):
    if prev: step(prev, s)
    prev = s
