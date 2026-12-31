       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXSRW.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT ITEMS ASSIGN TO "items.idx"
               ORGANIZATION INDEXED
               ACCESS MODE SEQUENTIAL
               RECORD KEY ITEM-KEY
               FILE STATUS IST.
       DATA DIVISION.
       FILE SECTION.
       FD  ITEMS.
       01  ITEM-REC.
           05  ITEM-KEY    PIC X(2).
           05  ITEM-QTY    PIC S9(3).
       WORKING-STORAGE SECTION.
       01  IST             PIC XX.
       01  Q               PIC -ZZ9.
       01  N               PIC 9.
       PROCEDURE DIVISION.
       CREATE-ITEMS.
           OPEN OUTPUT ITEMS
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 5
               STRING "I" N DELIMITED BY SIZE INTO ITEM-KEY
               COMPUTE ITEM-QTY = 30 - N * 10
               WRITE ITEM-REC INVALID KEY DISPLAY "?" END-WRITE
           END-PERFORM
           CLOSE ITEMS.
       CHANGE-ITEMS.
           OPEN I-O ITEMS
           READ ITEMS
           ADD 1 TO ITEM-QTY
           REWRITE ITEM-REC
           DISPLAY "SAME KEY    " IST
           READ ITEMS
           MOVE "X2" TO ITEM-KEY
           REWRITE ITEM-REC
               INVALID KEY DISPLAY "CHANGED KEY " IST
           END-REWRITE
           READ ITEMS
           DELETE ITEMS
           DISPLAY "DELETE " ITEM-KEY "   " IST
           CLOSE ITEMS.
       SHOW-ITEMS.
           OPEN INPUT ITEMS
           READ ITEMS
           PERFORM UNTIL IST = "10"
               MOVE ITEM-QTY TO Q
               DISPLAY ITEM-KEY Q
               READ ITEMS
           END-PERFORM
           CLOSE ITEMS
           STOP RUN.
