# COBOL

A COBOL runtime written from scratch in Rust, with no dependencies. It compiles a program and runs it. The aim is to do byte for byte what [GnuCOBOL](https://gnucobol.sourceforge.io/) 3.2 does.

GnuCOBOL itself, as Ubuntu 26.04 ships it, runs unchanged in rekernel and serves as the reference. Nobody read its source: the runtime comes from the manual and from watching GnuCOBOL run.

## Run a program

You need a Rust toolchain with edition 2024 (made with 1.100.1).

```sh
cargo build --release
./target/release/cob run program.cob
./target/release/cob check program.cob   # compile only
```

Fixed and free format both work. Copybooks, input files and output files are looked up in the current folder. The exit status is the program's own. 2 means that the program doesn't compile.

As a library: `compile()` and `run()` in [`src/lib.rs`](src/lib.rs). A program reaches files, the terminal and the clock only through the `Host` trait, so it can run where there is no disk. The library compiles to WebAssembly, but there is no page or Worker for it yet.

## Score

| Programs that match GnuCOBOL 3.2 | First run | Now |
|---|---|---|
| Open: the author of the runtime could read them | 184 of 205 | 205 of 205 |
| Sealed: the author never saw them | 213 of 244 | 239 of 244 |

A program matches if its output, its exit status and every file that it wrote are the same, byte for byte. If GnuCOBOL refuses a program, the runtime has to refuse it too.

By area: [first run, sealed](docs/results/first-run-sealed.txt) and [now, sealed](docs/results/now-sealed.txt).

What the score shows: ordinary programs of up to about 200 lines, with decimal math, records, tables, files, sorting, reports, subprograms and copybooks, nearly always give the same bytes.

What it doesn't show:

- **It isn't the official suite.** NIST's COBOL-85 tests weren't run. The place that hosts them, www.itl.nist.gov, couldn't be reached from the computer where this was built, and their terms weren't read. GnuCOBOL's own report counts 9,748 tests in 426 programs there.
- **The tests and the runtime come from the same kind of model.** Separate Claude sessions wrote the tests, from the manual, before the runtime existed. They may miss the same things.
- **The sealed score isn't blind any more.** After the first run, the author saw how many sealed programs matched in each area, though never which ones or why. The first run is the clean number.
- **GnuCOBOL isn't the standard.** Where it differs from the standard, the runtime follows GnuCOBOL.
- **No production program was tried.** Dialects of IBM and Micro Focus weren't either.

Two more comparisons were used to find mistakes, so they measure less:

- 1,627 small programs that the author wrote, with what GnuCOBOL did: 1,583 match ([the rest](docs/results/now-probes.txt)). `python3 tools/probes.py`
- Random programs, run in both (`tools/fuzz`). The differences in MOVE are text that goes into a packed or floating number, where GnuCOBOL gives garbage:

| Random programs | Compared | Differ |
|---|---|---|
| MOVE between types | 145 | 15 |
| Arithmetic | 150 | 1 |
| Comparisons | 373 | 15 |
| Edited numbers | 292 | 2 |
| STRING, UNSTRING, INSPECT | 428 | 3 |
| Functions | 400 | 0 |
| Indexed files | 60 | 5 |
| Relative files | 60 | 7 |
| Reports | 75 | 15 |

Speed: a loop of 3 million rounds with FUNCTION MOD, a table and a packed sum takes 3.9 s here and 1.1 s in GnuCOBOL, which compiles to machine code.

## What is missing

- SCREEN SECTION and COMMUNICATION SECTION
- Literals of more than 38 digits
- National characters (`N"..."` is taken as plain text)
- The numbers of FUNCTION RANDOM: ours are different ones
- Report writer: page breaks in unusual reports. See the 15 above
- Indexed and relative files have a format of our own. GnuCOBOL can't read them, and we can't read GnuCOBOL's

## Where it differs on purpose

GnuCOBOL's faults are copied, except where it writes garbage or loses data:

- A picture like `+$$9` that is too small for its value: GnuCOBOL puts zero bytes in it.
- `$$$$-` loses the sign or a digit.
- COMPUTE into `$$$.$$` loses the cents.
- Moving `9(3)DB` back to a number loses the sign.
- REWRITE of an empty place in a relative file: GnuCOBOL says 00 and writes nothing. We say 23.
- Text into COMP-1, COMP-2 or COMP-3 gives garbage there, zero or the number here.
- `IF N > -100000` is false there if N is a small PIC 9(4) DISPLAY number. It is true here.
- Reading memory that a CALL never passed: GnuCOBOL crashes. We give zero bytes.

## Check it yourself

You need Linux with root for chroot, Python 3 and gpgv. For the rekernel part you need Node 24, and rekernel itself [installed](../library/README.md#install) in this folder.

```sh
python3 -I reference/root.py amd64 /tmp/amd64.tar   # Ubuntu's GnuCOBOL, from Ubuntu's servers, signatures checked
python3 -I reference/root.py arm64 /tmp/arm64.tar
mkdir /tmp/root && tar -xf /tmp/amd64.tar -C /tmp/root

sudo COBOL_ROOT=/tmp/root python3 tools/ref.py check tests/cases/*   # GnuCOBOL still gives what was recorded
node reference/run.ts /tmp/arm64.tar tests/cases --part 0/12 --twice   # a twelfth of them in rekernel, twice
cargo test --release                                            # the runtime
```

All 449 cases gave the same bytes in rekernel (arm64) as on the computer itself (amd64). Running a part twice from the same seed gave the same digest of all memory.

[`tests/FORMAT.md`](tests/FORMAT.md) describes a case. [`tests/SEALED.sha256`](tests/SEALED.sha256) has the hashes of the sealed files, written before the runtime was.

## How it works

`pre.rs` turns source into words, with COPY, REPLACE and the directives. `lex.rs` makes tokens of them. `parse.rs`, `data.rs`, `stmt.rs` and `rep.rs` compile in one pass into a flat list of operations (`ir.rs`). `vm.rs` runs the list, with `field.rs` for MOVE and pictures, `num.rs` for exact decimals, `files.rs`, `func.rs`, `vmrep.rs` for reports and `routines.rs` for CBL_TOUPPER and its like.

MIT.
