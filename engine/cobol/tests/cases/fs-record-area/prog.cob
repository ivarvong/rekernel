       IDENTIFICATION DIVISION.
       PROGRAM-ID. RECAREA.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT PAIRS ASSIGN "pairs.dat" SEQUENTIAL STATUS PST.
       DATA DIVISION.
       FILE SECTION.
       FD  PAIRS.
       01  PAIR-REC           PIC X(8).
       01  PAIR-NUMS.
           05  LEFT-N         PIC 9(4).
           05  RIGHT-N        PIC 9(4).
       WORKING-STORAGE SECTION.
       01  PST                PIC XX.
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT PAIRS.
           MOVE 12 TO LEFT-N. MOVE 3400 TO RIGHT-N.
           WRITE PAIR-REC.
           MOVE "99998888" TO PAIR-REC.
           WRITE PAIR-NUMS.
           CLOSE PAIRS.
           OPEN INPUT PAIRS.
           READ PAIRS.
           ADD LEFT-N TO RIGHT-N.
           DISPLAY PAIR-REC " " PST.
           READ PAIRS.
           SUBTRACT 8888 FROM RIGHT-N.
           DISPLAY PAIR-REC " " PST.
           CLOSE PAIRS.
           STOP RUN.
