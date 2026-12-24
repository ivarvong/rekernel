# rekernel-kernel

Linux 7.3.4 compiled to WebAssembly, with an arm64 emulator for its programs and a small file system with busybox. It is the kernel that [rekernel](https://github.com/ivarvong/rekernel) runs, and isn't meant to be used without it.

## What is in it

The package as a whole is under the GNU General Public License, version 2 (`LICENSE`). `kernel.wasm` holds these works:

| Work | Version | Licence |
|---|---|---|
| [Linux](https://kernel.org), with the port to WebAssembly in unkernel's patches, which grew from Joel Severin's [linux-wasm](https://github.com/joelseverin/linux-wasm) | 7.3.4, commit `7595a62d45ee`, and 38 patches | GPL-2.0-only with the syscall note |
| [unkernel](https://github.com/pithings/unkernel), Copyright (C) 2026 Pooya Parsa: the emulator, the start of the file system and its tools (`kwbox`, `kw_drv_video.so`, `libvulkan_kw.so`, scripts) | `6bde669dbd8b` | GPL-2.0-or-later |
| Changes of ours: 7 patches to Linux and 4 to unkernel, in `kernel/patches/` of the source | those of this version | as the work that they change |
| [BusyBox](https://busybox.net), as Alpine Linux builds it, unchanged | 1.37.0, Alpine's `busybox-static-1.37.0-r31` | GPL-2.0-only |
| [musl](https://musl.libc.org), linked into busybox (Alpine's) and `kwbox` (Zig's) | 1.2.6 (Alpine's) and Zig's own copy | MIT, notice below |
| [utmps](https://skarnet.org/software/utmps/) and [skalibs](https://skarnet.org/software/skalibs/), linked into busybox | 0.1.3.3 and 2.15.0.0 | ISC, notices below |
| [gcc](https://gcc.gnu.org)'s runtime library, 16 functions linked into busybox, and header code of [fortify-headers](https://github.com/jvoisin/fortify-headers) | 15.2.0 and 3.0.1 | GPL-3.0-or-later with the GCC Runtime Library Exception, and 0BSD |
| [Zig](https://ziglang.org)'s standard library and compiler-rt, linked into the emulator and the tools | 0.16.0 | MIT, notice below |

`kw_drv_video.so` and `libvulkan_kw.so` were compiled with the headers of [libva](https://github.com/intel/libva) 2.22.0 (MIT) and of [Vulkan](https://github.com/KhronosGroup/Vulkan-Headers) 1.4.309 (Apache-2.0 or MIT). rekernel uses neither of the two. `id.js`, `index.js` and their types are ours.

## The source

The complete source, with the scripts that build it, is one archive: `rekernel-kernel-7.3.4-1-source.tar.zst`. It is offered in the same place as this package. Its SHA-256 is

    SOURCE_SHA256

It has every work of the table, Alpine's recipes, patches and configuration for busybox and what is linked into it, and `kernel/build.sh`, which makes `kernel.wasm` from them, busybox included. It fetches only the general tools: LLVM, Binaryen and the source of gcc. `kernel/README.md` explains the build.

The version of this package is that of Linux, and after the hyphen the number of our build.

## Notices

musl:

    Copyright © 2005-2020 Rich Felker, et al.

Zig:

    Copyright (c) Zig contributors

Both are under these terms:

    Permission is hereby granted, free of charge, to any person obtaining
    a copy of this software and associated documentation files (the
    "Software"), to deal in the Software without restriction, including
    without limitation the rights to use, copy, modify, merge, publish,
    distribute, sublicense, and/or sell copies of the Software, and to
    permit persons to whom the Software is furnished to do so, subject to
    the following conditions:

    The above copyright notice and this permission notice shall be
    included in all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
    EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
    MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
    IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
    CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
    TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
    SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

utmps and skalibs:

    Copyright (c) 2018-2026 Laurent Bercot <ska-skaware@skarnet.org>
    Copyright (c) 2011-2026 Laurent Bercot <ska-skaware@skarnet.org>

    Permission to use, copy, modify, and distribute this software for any
    purpose with or without fee is hereby granted, provided that the above
    copyright notice and this permission notice appear in all copies.

    THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
    WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
    MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
    ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
    WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
    ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
    OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
