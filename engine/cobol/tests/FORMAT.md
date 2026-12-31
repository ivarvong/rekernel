# Test format

One case is one folder:

| | |
|---|---|
| `prog.cob` | the program, and any subprograms after it in the same file (`END PROGRAM`) |
| `about` | one line: which feature it is about |
| `*.cpy`, other files | copybooks and input files. They are in the current folder when the program is compiled and run |
| `stdin` | what the program reads from the keyboard. Without it, nothing |
| `expect/stdout`, `expect/status` | recorded from GnuCOBOL 3.2: every byte of standard output, and the exit status. `refused` if it doesn't compile |
| `expect/files/` | every file that the program made or changed |

Rules for a program:

1. `cobc -x prog.cob`, with no other options, compiles it, or refuses it if that is the point.
2. The result doesn't depend on the date, the time, the process, the folder, addresses, or data that was never set.
3. No undefined behavior: no index outside its table, no operand overlap that the standard forbids.
4. Indexed files are named `*.idx` (with alternate keys also `*.idx.1` and so on), relative files `*.rel` and sort files `*.srt`. Their bytes aren't compared, because every COBOL has a format of its own. The program reads them back and prints them.
5. It ends with `STOP RUN` or `GOBACK`, and within a second.
