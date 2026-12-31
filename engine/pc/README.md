# A PC that runs DOS

A small 16-bit PC in one WebAssembly module that imports nothing: an 80386 with its coprocessor, a BIOS, VGA, a keyboard, a timer and disks, in Rust. It boots FreeDOS's kernel and shell, compiled from unchanged source. The same seed gives the same bytes. Every call to DOS and the BIOS can be written down.

It is there for programs whose behaviour you want to know exactly, like an old compiler that you're writing a new one for.

![FreeDOS on it](freedos.png)

## Run a program

You need Node 22 or newer, and Rust 1.100.1 to build it. FreeDOS needs git, make, gcc, nasm and Open Watcom, which the script builds if you don't have it.

```sh
sh build.sh /tmp/pc
sh freedos/build.sh /tmp/pc
mkdir /tmp/c && printf 'ECHO hello > OUT.TXT\r\nTYPE OUT.TXT\r\n' > /tmp/c/GO.BAT
node dos.mjs /tmp/c --trace /tmp/trace.txt --screen /tmp/screen.png
```

The folder is drive C:. `GO.BAT` runs. Files that the program writes come back into the folder, and its screen is printed as text. The trace looks like this: time in milliseconds, address, call, result.

```text
1284.6506 11ba:a186   int 21/3c create "OUT.TXT" CX=0000
1295.1899 11ba:a174   int 21/3d open "OUT.TXT" AL=00
```

- `--keys 'text{enter}'` types when the program waits for a key.
- `--seed N` changes how long the disk takes, when keys arrive and when the machine was switched on.
- `--limit S` stops after S seconds in the machine. `--clock 1990-06-01T09:00:00` sets the date.
- `--watch ports,in,irq,faults` adds port writes, port reads, interrupts and processor faults to the trace.
- `--no-fpu` takes the coprocessor out.
- `--msdos FOLDER` boots MS-DOS 4.00 in place of FreeDOS. Microsoft published its source, and [`check/msdos.mjs`](check/msdos.mjs) builds it on this machine with Microsoft's own tools of 1988.

From JavaScript, `run()` in [`dos.mjs`](dos.mjs) takes files and gives back files, screen and trace. `Machine` in [`host.mjs`](host.mjs) is the machine itself: run it in steps, type, look at the memory, take a snapshot.

## Why an 80386

FreeDOS and most DOS programs need only an 8088. A 386 runs all of that, and the tools that were compiled for a 386 in real mode too. It is also the processor with the best test data: [SingleStepTests](https://github.com/SingleStepTests/80386) recorded a real 386EX.

## What was checked

| What | Against | Result |
|---|---|---|
| Each instruction in real mode | 1,758,699 tests recorded from a real 386EX | 29 differ |
| Coprocessor instructions | an Intel Xeon, 16.2 million random tests | 79 differ, and 1 in 28 sines, logarithms and the like is off by one in the last of 64 bits |
| Whole programs | QEMU 8.2.2 with the same disks | shell commands, graphics and Microsoft's own build of MS-DOS 4.00 (859 of 864 files) come out the same, but for 5 listings with a clock time in them. Sines, cosines and tangents don't, and there QEMU is the less exact one |
| Video modes, BIOS answers, keys | QEMU's BIOS | the usual colour modes are equal; the rest is listed |
| Replay | itself | 8 of 8 seeds the same in every byte |

[CLAIMS.md](CLAIMS.md) has the commands, everything that differs, and what each check doesn't show.

## Limits

- **Real mode only.** A program that switches to protected mode stops the machine with a message. So no Windows 3, no DOS extenders and no HIMEM or EMM386. 640 KB of memory and nothing above 1 MB.
- **Not the speed of a real PC.** Every instruction takes the same time, 100 ns unless you change it. A program that counts loops to wait runs at a speed that no real PC had.
- **Missing:** mouse, sound card, serial ports, network, CGA and EGA adapters of their own, and access to the floppy controller past the BIOS. The speaker's tones are kept for the host, but nothing plays them.
- **The trace** sees `INT` instructions. A program that calls DOS with a far call isn't in it.
- **FreeDOS** was compiled here from its source. The binaries that freedos.org publishes haven't been tried.
- Tried in Node on x86-64 Linux only. Nobody has reviewed it as a sandbox for hostile code.

## Speed

About 145 million instructions a second for ordinary code in Node 22, which is more than ten times a fast 386. Floating point and graphics are slower, about 50 million. FreeDOS gets from switch-on to its prompt in about 0.15 seconds.

## Licences

The module is MIT, its BIOS included. Nothing in it was copied from another BIOS or emulator. Its letters come from [unscii](https://github.com/viznut/unscii) (public domain). FreeDOS is GPL-2.0: it is a file that the machine loads, and it isn't in this repository. The files that the checks download are MIT.
