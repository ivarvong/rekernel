       IDENTIFICATION DIVISION.
       PROGRAM-ID. FIXIN.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT CARDS ASSIGN "cards.dat" ORGANIZATION SEQUENTIAL
               STATUS CS.
       DATA DIVISION.
       FILE SECTION.
       FD  CARDS RECORD CONTAINS 11 CHARACTERS.
       01  CARD.
           05 SUIT          PIC X.
           05 FACE          PIC 99.
           05 AMOUNT        PIC S9(4)V99.
           05 TAG           PIC XX.
       WORKING-STORAGE SECTION.
       01  CS               PIC XX.
       01  SHOW-AMT         PIC +ZZZ9.99.
       01  SUM-AMT          PIC S9(6)V99 VALUE 0.
       PROCEDURE DIVISION.
       A.
           OPEN INPUT CARDS.
       B.
           READ CARDS AT END GO TO C.
           ADD AMOUNT TO SUM-AMT.
           MOVE AMOUNT TO SHOW-AMT.
           DISPLAY SUIT "-" FACE " " SHOW-AMT " " TAG " " CS.
           GO TO B.
       C.
           MOVE SUM-AMT TO SHOW-AMT.
           DISPLAY "SUM " SHOW-AMT " " CS.
           CLOSE CARDS.
           STOP RUN.
