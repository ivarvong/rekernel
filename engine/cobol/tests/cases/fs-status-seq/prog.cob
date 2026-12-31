       IDENTIFICATION DIVISION.
       PROGRAM-ID. STSEQ.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT GONE ASSIGN "nothere.dat" STATUS S1.
           SELECT WORK ASSIGN "work.dat" STATUS S2.
       DATA DIVISION.
       FILE SECTION.
       FD  GONE.
       01  GONE-REC   PIC X(8).
       FD  WORK.
       01  WORK-REC   PIC X(8).
       WORKING-STORAGE SECTION.
       01  S1         PIC XX VALUE "--".
       01  S2         PIC XX VALUE "--".
       PROCEDURE DIVISION.
       MAIN.
           OPEN INPUT GONE
           DISPLAY "OPEN INPUT MISSING   " S1
           OPEN I-O GONE
           DISPLAY "OPEN I-O MISSING     " S1
           CLOSE GONE
           DISPLAY "CLOSE NOT OPEN       " S1
           READ GONE
           DISPLAY "READ NOT OPEN        " S1
           MOVE "X" TO WORK-REC
           WRITE WORK-REC
           DISPLAY "WRITE NOT OPEN       " S2
           REWRITE WORK-REC
           DISPLAY "REWRITE NOT OPEN     " S2
           OPEN OUTPUT WORK
           DISPLAY "OPEN OUTPUT          " S2
           OPEN OUTPUT WORK
           DISPLAY "OPEN AGAIN           " S2
           READ WORK
           DISPLAY "READ OPEN OUTPUT     " S2
           MOVE "RECORD 1" TO WORK-REC
           WRITE WORK-REC
           DISPLAY "WRITE                " S2
           CLOSE WORK
           DISPLAY "CLOSE                " S2
           OPEN INPUT WORK
           WRITE WORK-REC
           DISPLAY "WRITE OPEN INPUT     " S2
           READ WORK
           DISPLAY "READ                 " S2
           READ WORK
           DISPLAY "READ AT END          " S2
           READ WORK
           DISPLAY "READ PAST END        " S2
           CLOSE WORK
           CLOSE WORK
           DISPLAY "CLOSE TWICE          " S2
           OPEN I-O WORK
           MOVE "RECORD 2" TO WORK-REC
           REWRITE WORK-REC
           DISPLAY "REWRITE BEFORE READ  " S2
           WRITE WORK-REC
           DISPLAY "WRITE OPEN I-O       " S2
           CLOSE WORK
           STOP RUN.
