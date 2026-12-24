#!/bin/bash
# SPDX-License-Identifier: MIT
# Mistakes planted in the recorder, one at a time. The comparison with QEMU must notice each, and must pass the recorder as it is: checked first. Needs what wasm/recorder.sh needs.
cd "$(dirname "$0")/.."; . test/needs.sh; needs guest/build/branches{,.full} guest/build/branches-glibc{,.full}; T=$(mktemp -d); trap 'rm -r "$T"' EXIT; n=0; ok=0
check() { local p; for p in branches branches-glibc; do OBSERVER_RECORDER="$1" test/qemu.sh guest/build/$p 1 20 > "$T/check" 2>&1 || return 1; done; }
bash wasm/recorder.sh "$T/as-is.wasm" > "$T/log" 2>&1 && check "$T/as-is.wasm" || { echo "FAIL the recorder as it is doesn't pass, so nothing below would mean anything:"; cat "$T/log" "$T/check" 2> /dev/null; exit 1; }
echo "ok   the recorder as it is passes"
while IFS='~' read -r name from to; do
	F="$from" R="$to" python3 -c 'import os,sys; s=open("wasm/recorder.c").read(); f,r=os.environ["F"],os.environ["R"]; assert s.count(f)==1,(s.count(f),f); open(sys.argv[1],"w").write(s.replace(f,r))' "$T/m.c" || exit 1
	[[ $name = *store* ]] && sed -i 's/^IMPORT("peek", "u32").*/&\nIMPORT("peek", "poke") void poke(u32 a, u32 v);/' "$T/m.c"
	sed 's/^(module/&/; $ s/)$/\n  (func (export "poke") (param i32 i32) (i32.store (local.get 0) (local.get 1))))/' wasm/peek.wat > "$T/peek.wat"
	P=; [[ $name = *store* ]] && P="$T/peek.wat"
	PEEK=$P bash wasm/recorder.sh "$T/m.wasm" "$T/m.c" > "$T/log" 2>&1; n=$((n + 1))
	if grep -q "guest's memory" "$T/log"; then ok=$((ok + 1)); echo "ok   refused at the build: $name"; continue; fi
	[ -s "$T/m.wasm" ] || { echo "FAIL doesn't build: $name"; cat "$T/log"; continue; }
	if check "$T/m.wasm"; then echo "FAIL not noticed: $name"; else ok=$((ok + 1)); echo "ok   noticed: $name"; fi
	rm -f "$T/m.wasm"
done <<'M'
the condition's sense for ls~case 4: r = C && !Z; break;~case 4: r = C || Z; break;
arithmetic shift as logical~v = (sf ? (u64)((i64)v >> k)~v = (sf ? v >> k
12-bit immediate not shifted~if (i >> 22 & 1) b <<= 12;~
a chained compare that fails keeps the old flags~setf(i >> 30 & 1 ? K_SUB : K_ADD, w, a, b, pc); else setf(K_FIXED, w, i & 15, 0, pc);~setf(i >> 30 & 1 ? K_SUB : K_ADD, w, a, b, pc);
bit number of tbz without its high bit~u32 b = sf << 5 | bits(i, 23, 19);~u32 b = bits(i, 23, 19);
the value loaded taken before the load~p.b = p.lw > 3 ? V(p.rt, 0) : X(p.rt);~p.b = p.b;
sign extension of an index~else if (o == 6) x = (u64)(i64)(int32_t)x;~
fcsel left out~case 3: by_flags(C_SELECT, U_FSELECT, bits(i, 15, 12)); break;~case 3: break;
cbz on 32 bits reads 64~u64 a = X(t) & mask(sf); u32 taken = (a == 0)~u64 a = X(t); u32 taken = (a == 0)
the high half of a vector~q ? V(m1, 1) : 0);~q ? V(m1, 0) : 0);
a store into the guest~u32 sf = i >> 31, w = 2 + sf;~u32 sf = i >> 31, w = 2 + sf; poke(regs, 0);
M
echo "$ok of $n"; [ $ok = $n ]
