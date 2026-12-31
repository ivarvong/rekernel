       IDENTIFICATION DIVISION.
       PROGRAM-ID. REDEF.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  DATE-NUM             PIC 9(8) VALUE 20261231.
       01  DATE-PARTS REDEFINES DATE-NUM.
           05  D-YEAR           PIC 9(4).
           05  D-MONTH          PIC 99.
           05  D-DAY            PIC 99.
       01  DATE-CHARS REDEFINES DATE-NUM.
           05  D-CHAR           PIC X OCCURS 8 TIMES.
       01  TRANSACTION-REC.
           05  T-TYPE           PIC X.
           05  T-BODY           PIC X(10).
           05  T-SALE REDEFINES T-BODY.
               10  S-ITEM       PIC X(4).
               10  S-PRICE      PIC 9(4)V99.
           05  T-REFUND REDEFINES T-BODY.
               10  R-REASON     PIC X(2).
               10  R-AMOUNT     PIC S9(6)V99.
           05  T-AFTER          PIC X(2) VALUE "!!".
       PROCEDURE DIVISION.
       OVERLAY.
           DISPLAY "DATE  " D-DAY "." D-MONTH "." D-YEAR.
           MOVE 1 TO D-DAY.
           ADD 1 TO D-YEAR.
           DISPLAY "NUM   " DATE-NUM.
           DISPLAY "CHARS " D-CHAR(4) D-CHAR(8).
           MOVE "9" TO D-CHAR(1).
           ADD 1 TO DATE-NUM.
           DISPLAY "NUM   " DATE-NUM " " D-YEAR.
           MOVE "S" TO T-TYPE.
           MOVE "BOLT" TO S-ITEM. MOVE 12.75 TO S-PRICE.
           DISPLAY "SALE   [" TRANSACTION-REC "]".
           MOVE "R" TO T-TYPE.
           MOVE "DM" TO R-REASON. MOVE -3.5 TO R-AMOUNT.
           DISPLAY "REFUND [" TRANSACTION-REC "]".
           DISPLAY "AS SALE " S-ITEM " AS BODY " T-BODY(3:4).
           MOVE SPACES TO T-BODY.
           DISPLAY "CLEAR  [" TRANSACTION-REC "]".
           STOP RUN.
