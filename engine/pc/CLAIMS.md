# Claims about the PC, and how to check them

December 31, 2026. In `engine/pc`, after `sh build.sh /tmp/pc`, `sh freedos/build.sh /tmp/pc` and `(cd machine && cargo build --release --bins)`. The checks against QEMU need `qemu-system-i386` 8.2.2, nasm and `WATCOM`, the folder of an Open Watcom. `pc.wasm`: 695,574 bytes, SHA-256 `7728b06ddd0c375df3e58b73f271832e59d3f8e72280ea57952ead0bda7a322f`, with Rust 1.100.1.

| # | Claim | Command | Result |
|---|---|---|---|
| P1 | FreeDOS boots from a diskette to its shell and runs a batch file from a hard disk | `node dos.mjs FOLDER` | kernel 2046 and FreeCOM 0.87, both compiled from unchanged source |
| P2 | Instructions do what a real 386EX does | `python3 -I check/single.py TESTS machine/target/release/single`, TESTS: [SingleStepTests/80386](https://github.com/SingleStepTests/80386) at `96d4dca` | 1,758,699 tests, 29 differ. 126,327 more differ only in flags that Intel's manual leaves undefined |
| P3 | That check can fail | the same with two planted mistakes | 7,602 differ |
| P4 | Coprocessor instructions do what Intel's do | `sh check/x87.sh 1000000 SEED`, seeds 2 to 21, on x86-64 | 16,159,956 tests, 79 differ. 60,885 of about 1.7 million functions (sine, logarithm and so on) are off by one in the last of 64 bits, none by more |
| P5 | Whole programs give the same files as in QEMU | `node check/whole.mjs` | shell commands (26 files) and every graphics mode's pictures (562,880 bytes): the same. Floating point: 4 programs, each with differences, explained below |
| P6 | Microsoft's tools of 1988 build MS-DOS 4.00 on it | `node check/msdos.mjs REPO OUT here`, then `qemu`, then `compare OUT`; REPO: [microsoft/MS-DOS](https://github.com/microsoft/MS-DOS) at `2d04cac` | all 56 folders, 865 files with 63 programs and drivers, in 11,220 M instructions and 141 seconds. QEMU makes 859 of the 864 that were compared byte for byte the same. The other 5 are listings that print the time of day and the free memory |
| P7 | It replays | `node replay.mjs 8` | 8 of 8 seeds the same in every byte of the module: in one go, in random pieces, with each of V8's two compilers, and from a snapshot on. 8 different ends |
| P8 | That check can fail | `node replay.mjs 4 plant`: one disk answer comes 1 ns later | noticed 4 of 4 |
| P9 | Watching doesn't change the run | part of P7 | with everything watched: the same memory, time, instructions and picture |
| P10 | The BIOS sets the screen up as QEMU's does | `node check/bios.mjs video` | registers and colours of modes 0 to 6, 0Dh, 0Eh, 10h, 12h and 13h are equal but for one. Differences below |
| P11 | Keys give the same codes as QEMU's BIOS | `node check/bios.mjs keys` | 310 of 341. The other 31 are deliberate |

## What each check shows

- **P2** is the strongest. The answers were recorded from the real chip, one instruction at a time, with registers, flags and memory. It doesn't test timing, interrupts between instructions, or protected mode.
- **P4** compares with a chip of today, not with a 387. Intel changed details since then, and this can't show them. FYL2XP1 is tested only for the small numbers that Intel defines it for.
- **P5 and P6** test everything together, but against another program that can be wrong itself. QEMU doesn't keep a PC's timing, and neither do we, so nothing here says how fast a real PC would be.
- **P7** says that a run repeats, not that it is right.
- Nothing here has been compared with a real PC.

## What differs

**P2, 29 tests:**

- 6 read ports that are part of the 386EX chip itself and not of a PC.
- 4 copy over their own instruction while it repeats. The real chip had already fetched it.
- 9 divide with a result that just doesn't fit. The real chip gives 80h where Intel's manual says that it faults.
- 10 are flags after `AAM 0`, which divides by zero.

**P4, 79 tests:** mostly remainders with underflow unmasked, scaling by zero, and the sine of numbers written in a form that no processor produces.

**P5, floating point:**

- Sine, cosine and tangent: QEMU works them out with 53 bits, a real coprocessor with 64. A program that uses the coprocessor for tangents differs from QEMU in one of 60. A program that Open Watcom built for computers without one uses it for all three if it finds it, and 70 of 180 lines differ. Worked out to 60 digits, ours are never further off than 3 in the last place, QEMU's up to 26.
- `FBLD` followed by `FBSTP`, with precision set to 53 bits: QEMU loses the last digits of an 18 digit number. Ours keeps them, as the Xeon does.
- `FSAVE` in real mode: QEMU writes the layout of protected mode. Intel's manual gives real mode its own, which is ours.
- An unmasked error reaches the program through IRQ 13 in both.

**P6:** `KSTRING.OBJ` is the file that wasn't compared, because one folder makes it for others. The MS-DOS that comes out boots here and in QEMU (`node check/msdos.mjs boot OUT`). `VER`, `DIR` and `SORT` write the same there. `MEM` and `CHKDSK` show other figures for free memory, because QEMU's BIOS keeps 1 KB for itself. The sources needed three repairs, which `check/msdos.mjs` names: line ends, three damaged files, and one folder built at a time. QEMU 8.2.2 as it comes gets one of the assembler's runs wrong (`masm dcopysm.asm` in `CMD\DISKCOPY`): MASM jumps into data and DOS stops with a damaged memory chain. When QEMU translates one instruction at a time, the same run works and gives our file, so `check/msdos.mjs` runs it that way. That is slow, so QEMU builds the folders side by side, each with the files that our machine made of the others.

**P10:** Colour modes differ from QEMU in one unused bit field (graphics register 7) and three bytes of BIOS variables that QEMU leaves at zero. Mode 11h has black and white in all 16 palette entries where QEMU has two. The grey modes 7 and 0Fh have other greys. QEMU ignores a request for 350-line text and we don't. `node check/bios.mjs misc` prints the other calls: ours says 640 KB where QEMU keeps one, has a printer and a game port, and returns no leftovers in registers.

**P11:** F11, F12, and combinations like Alt with an arrow didn't exist on the first keyboards. IBM's BIOS hides them from the old key calls (INT 16h, functions 0 and 1), and ours does too. QEMU's passes them on. The new calls give the same codes.

## Not tried

FreeDOS's published binaries, original QuickBASIC or QBASIC, games, browsers, Macs, Cloudflare.
