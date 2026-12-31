       IDENTIFICATION DIVISION.
       PROGRAM-ID. MERGE3.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT M1 ASSIGN "m1.txt" LINE SEQUENTIAL.
           SELECT M2 ASSIGN "m2.txt" LINE SEQUENTIAL.
           SELECT M3 ASSIGN "m3.txt" LINE SEQUENTIAL.
           SELECT MOUT ASSIGN "merged.txt" LINE SEQUENTIAL.
           SELECT MW ASSIGN "merge.srt".
       DATA DIVISION.
       FILE SECTION.
       FD  M1.
       01  M1-R    PIC X(8).
       FD  M2.
       01  M2-R    PIC X(8).
       FD  M3.
       01  M3-R    PIC X(8).
       FD  MOUT.
       01  MOUT-R  PIC X(8).
       SD  MW.
       01  MW-R.
           02 MW-K PIC 9(4).
           02 MW-V PIC X(4).
       WORKING-STORAGE SECTION.
       01  FIN     PIC 9 VALUE 0.
       01  C       PIC 99 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           MERGE MW ON ASCENDING KEY MW-K
               USING M1 M2 M3
               GIVING MOUT.
           OPEN INPUT MOUT.
           PERFORM UNTIL FIN = 1
               READ MOUT AT END MOVE 1 TO FIN
               NOT AT END ADD 1 TO C DISPLAY C " " MOUT-R
               END-READ
           END-PERFORM.
           CLOSE MOUT.
           STOP RUN.
