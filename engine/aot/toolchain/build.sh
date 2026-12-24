#!/bin/bash
# SPDX-License-Identifier: MIT
# build.sh [OUT]: a C compiler for programs that run in a rekernel machine compiled ahead of time: musl 1.2.5 for wasm64
# whose system calls are the machine's kernel's (overlay/, the architecture "wasm64": aarch64's kernel ABI, one import,
# "kw" "syscall"), the helpers of LLVM's compiler-rt, and a wrapper around clang. From unkernel-worker's tools/kwlibc (MIT) at 1de98d1.
#   OUT/bin/rk-cc   OUT/bin/rk-ar   OUT/bin/rk-ranlib   OUT/sysroot/{include,lib}
# Needs clang and lld 20 (LLVM: the folder of clang, wasm-ld, llvm-ar) and curl. The two sources are downloaded and their sums
# checked, or given: MUSL_TARBALL, COMPILER_RT_TARBALL. On 4 cores it takes half a minute.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mkdir -p "${1:-out}" && cd "${1:-out}" && pwd)
LLVM=${LLVM:-/usr/lib/llvm-20/bin} W=$OUT/work J=${JOBS:-$(nproc)}
[ -x "$LLVM/clang" ] && [ -e "$LLVM/wasm-ld" ] || { echo "No clang and wasm-ld in $LLVM. On Ubuntu 24.04: apt install clang-20 lld-20 llvm-20. Elsewhere, give their folder in LLVM." >&2; exit 1; }
RT_URL=https://github.com/llvm/llvm-project/releases/download/llvmorg-20.1.2/compiler-rt-20.1.2.src.tar.xz
RT_SHA=eb4bec5583e28f69ae35715bce25f60a67a146286cefefe1f46e74e1aee6aba4
MUSL_URL=https://musl.libc.org/releases/musl-1.2.5.tar.gz
MUSL_SHA=a9a118bbe84d8764da0ea0d28b3ab3fae8477fc7e4085d90102b8596fc7c75e4
mkdir -p "$W" "$OUT/bin" "$OUT/sysroot/lib"
T=${MUSL_TARBALL:-$W/musl-1.2.5.tar.gz}
[ -f "$T" ] || curl -fsSL --retry 3 -o "$T" "$MUSL_URL"
echo "$MUSL_SHA  $T" | sha256sum -c - >/dev/null
R=${COMPILER_RT_TARBALL:-$W/compiler-rt-20.1.2.src.tar.xz}
[ -f "$R" ] || curl -fsSL --retry 3 -o "$R" "$RT_URL"
echo "$RT_SHA  $R" | sha256sum -c - >/dev/null
rm -rf "$W/compiler-rt"; mkdir "$W/compiler-rt"; tar xf "$R" -C "$W/compiler-rt" --strip-components=1
rm -rf "$W/musl"; mkdir "$W/musl"; tar xf "$T" -C "$W/musl" --strip-components=1
M=$W/musl

# The target: wasm64 with the features every engine we run on has. Exceptions carry setjmp/longjmp.
TARGET="--target=wasm64-unknown-unknown -mbulk-memory -msign-ext -mnontrapping-fptoint -mmutable-globals -mexception-handling -mllvm -wasm-enable-sjlj"

# arch/wasm64 = aarch64's headers (the kernel ABI: syscall numbers, struct layouts, LP64, 128-bit long double)
# with the files of overlay/ in place of the machine-specific ones.
mkdir -p "$M/arch/wasm64/bits"
cp "$M"/arch/aarch64/bits/* "$M/arch/wasm64/bits/"
cp "$M/arch/aarch64/kstat.h" "$M/arch/wasm64/"
cp "$M/arch/generic/bits/fenv.h" "$M/arch/wasm64/bits/fenv.h"           # no floating-point environment
sed -i 's/^TYPEDEF unsigned wchar_t;/TYPEDEF int wchar_t;/' "$M/arch/wasm64/bits/alltypes.h.in"  # clang's wchar_t for wasm
cp -r "$HERE/overlay/." "$M/"
sed -i 's/^aarch64\*) ARCH=aarch64 ;;/&\nwasm64*) ARCH=wasm64 ;;/' "$M/configure"
# Constructors: wasm-ld has no .init_array; it collects them in __wasm_call_ctors.
python3 - "$M/src/env/__libc_start_main.c" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
a = "static void libc_start_init(void)\n{\n\t_init();\n"
assert s.count(a) == 1
s = s.replace(a, "void __wasm_call_ctors(void);\n" + a + "\t__wasm_call_ctors();\n")
open(p, "w").write(s)
PY
# stdio's buffer: 1024 bytes is a syscall per KiB, and a syscall here costs microseconds (two stack switches).
grep -q '^#define BUFSIZ 1024$' "$M/include/stdio.h" && sed -i 's/^#define BUFSIZ 1024$/#define BUFSIZ 32768/' "$M/include/stdio.h"
# sigsetjmp: no signal mask to save where no handler runs.
python3 - "$M/include/setjmp.h" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
a = "int sigsetjmp (sigjmp_buf, int) __setjmp_attr;"
assert s.count(a) == 1
s = s.replace(a, a + "\n#ifdef __wasm__\n#define sigsetjmp(buf, save) setjmp(buf)\n#endif")
open(p, "w").write(s)
PY

# An int in a list of variable arguments takes 4 bytes here, and a whole register on arm64: where musl itself passes one to a function
# that reads a long, it has to be a long. Programs get the same from their headers, below.
sed -i -E 's/ioctl\(fd, (TCFLSH|TCXONC|TCSBRK), ([a-z0-9]+)\)/ioctl(fd, \1, (long)\2)/' "$M"/src/termios/tc{flush,flow,sendbreak}.c
sed -i -E 's/F_SETFD, (0|FD_CLOEXEC)\)/F_SETFD, (long)\1)/' "$M"/src/misc/wordexp.c "$M"/src/stdio/popen.c "$M"/src/dirent/fdopendir.c
[ "$(grep -lE '\(long\)(queue|action|0|FD_CLOEXEC)\)' "$M"/src/termios/tc{flush,flow,sendbreak}.c "$M"/src/misc/wordexp.c "$M"/src/stdio/popen.c "$M"/src/dirent/fdopendir.c | wc -l)" = 6 ]

(cd "$M" && CC="$LLVM/clang $TARGET" AR="$LLVM/llvm-ar" RANLIB="$LLVM/llvm-ranlib" CFLAGS="-O2" \
	./configure --target=wasm64 --prefix="$OUT/sysroot" --disable-shared --with-malloc=${KW_MALLOC:-mallocng} >"$W/musl-configure.log" 2>&1 \
	&& make -j"$J" >"$W/musl-make.log" 2>&1 && make install >>"$W/musl-make.log" 2>&1) || { tail -n 30 "$W/musl-make.log"; exit 1; }

# In programs, macros make each int a long where libc reads longs (overlay/arch/wasm64/bits/kwargs.h).
python3 - "$OUT/sysroot/include" <<'PY'
import sys
def add(h, *macros):
	p = sys.argv[1] + "/" + h; s = open(p).read(); i = s.rindex("#endif")
	open(p, "w").write(s[:i] + "#include <bits/kwargs.h>\n" + "".join("#define " + m + "\n" for m in macros) + "\n" + s[i:])
each = "__VA_OPT__(, __kw_each(__VA_ARGS__))"
add("unistd.h", "syscall(n, ...) syscall(n " + each + ", 0L, 0L, 0L, 0L, 0L, 0L)", *(f"{f}(path, ...) {f}(path {each})" for f in ("execl", "execlp", "execle")))
add("sys/prctl.h", "prctl(op, ...) prctl(op " + each + ", 0L, 0L, 0L, 0L)")
add("sys/ptrace.h", "ptrace(req, ...) ptrace(req __VA_OPT__(, __kw_ptrace(__VA_ARGS__)))")
add("sys/ioctl.h", "ioctl(fd, op, ...) ioctl(fd, op __VA_OPT__(, __kw_long((__VA_ARGS__))))")
add("fcntl.h", "fcntl(fd, op, ...) fcntl(fd, op __VA_OPT__(, __kw_long((__VA_ARGS__))))")
PY

# compiler-rt builtins (128-bit long double and integer helpers): the generic C files.
rm -rf "$W/rt" "$W/rtsrc"; mkdir "$W/rt"; cp -r "$W/compiler-rt/lib/builtins" "$W/rtsrc"
# clang's calls to the comparisons expect an int, as on aarch64; the generic choice is long.
sed -i 's/^typedef long CMP_RESULT;/typedef int CMP_RESULT;/' "$W/rtsrc/fp_compare_impl.inc"
for f in "$W"/rtsrc/*.c; do
	b=$(basename "$f" .c)
	case $b in atomic*|emutls|enable_execute_stack|eprintf|gcc_personality_v0|clear_cache|cpu_model|trampoline_setup|os_version_check|*_test|extendhfxf2|truncxfhf2|*xf*|*bf*|*hf*) continue ;; esac
	"$LLVM/clang" $TARGET -O2 -ffreestanding -nostdlibinc -isystem "$OUT/sysroot/include" -c "$f" -o "$W/rt/$b.o" 2>>"$W/rt.log" || echo "builtins: skipped $b" >>"$W/rt.log"
done
rm -f "$OUT/sysroot/lib/libkwrt.a"; "$LLVM/llvm-ar" rcs "$OUT/sysroot/lib/libkwrt.a" "$W"/rt/*.o

# rk-cc: clang for programs. __linux__ and friends are what sources test; the stack is 8 MiB at the bottom of memory
# (--stack-first), so an overflow traps instead of running into data. Pointers to functions are numbers from 4096 on (--table-base):
# the first would be 1 otherwise, which signal() takes for SIG_IGN.
cat > "$OUT/bin/rk-cc" <<SH
#!/bin/sh
link=1
# -pthread would make clang ask for a shared memory with atomics: there are no threads, and pthread_* are in libc.
for a in "\$@"; do shift; case "\$a" in -c|-E|-S|-M|-MM) link=0;; -pthread) continue;; esac; set -- "\$@" "\$a"; done
set -- $TARGET -nostdlibinc -isystem $OUT/sysroot/include -D__linux__ -D__linux -D__unix__ -D__unix -D__gnu_linux__ "\$@"
[ \$link = 1 ] && set -- "\$@" -nostdlib $OUT/sysroot/lib/crt1.o -L$OUT/sysroot/lib -lc -lkwrt -lc -Wl,--no-entry -Wl,--export=_start_c -Wl,--export=__heap_base -Wl,--stack-first -Wl,-z,stack-size=8388608 -Wl,--table-base=4096 --no-wasm-opt
[ \$link = 0 ] && exec $LLVM/clang "\$@"
# Linking: without the warning that libc's reference to a three-parameter main gets from a main(void) program (crt1.c).
err=\$(mktemp); $LLVM/clang "\$@" 2>"\$err"; rc=\$?
sed '/warning: function signature mismatch: main\$/,+3d' "\$err" >&2; rm -f "\$err"; exit \$rc
SH
printf '#!/bin/sh\nexec %s/llvm-ar "$@"\n' "$LLVM" > "$OUT/bin/rk-ar"; printf '#!/bin/sh\nexec %s/llvm-ranlib "$@"\n' "$LLVM" > "$OUT/bin/rk-ranlib"
chmod +x "$OUT/bin/rk-cc" "$OUT/bin/rk-ar" "$OUT/bin/rk-ranlib"
ls -l "$OUT/sysroot/lib"
