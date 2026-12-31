       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXORDER.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT PRICE-LIST ASSIGN "price.idx"
               ORGANIZATION IS INDEXED ACCESS IS RANDOM
               RECORD KEY IS PR-CODE STATUS IS PR-ST.
           SELECT ORDER-FILE ASSIGN "orders.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  PRICE-LIST.
       01  PR-REC.
           05  PR-CODE        PIC X(3).
           05  PR-PRICE       PIC 9(3)V99.
           05  PR-STOCK       PIC 9(3).
       FD  ORDER-FILE.
       01  OR-REC.
           05  OR-CODE        PIC X(3).
           05  OR-QTY         PIC 9(3).
       WORKING-STORAGE SECTION.
       01  PR-ST              PIC XX.
       01  EOF-ORD            PIC X VALUE "N".
           88  NO-ORDERS      VALUE "Y".
       01  W-EXT              PIC 9(6)V99.
       01  W-TOT              PIC 9(7)V99 VALUE 0.
       01  W-OUT              PIC $$$,$$9.99.
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 1000-BUILD.
           OPEN I-O PRICE-LIST INPUT ORDER-FILE.
           READ ORDER-FILE AT END SET NO-ORDERS TO TRUE.
           PERFORM 2000-ORDER UNTIL NO-ORDERS.
           CLOSE PRICE-LIST ORDER-FILE.
           MOVE W-TOT TO W-OUT.
           DISPLAY "TOTAL " W-OUT.
           STOP RUN.
       1000-BUILD.
           OPEN OUTPUT PRICE-LIST.
           MOVE "PEN00125050" TO PR-REC. WRITE PR-REC.
           MOVE "INK01050005" TO PR-REC. WRITE PR-REC.
           MOVE "PAD00399012" TO PR-REC. WRITE PR-REC.
           CLOSE PRICE-LIST.
       2000-ORDER.
           MOVE OR-CODE TO PR-CODE.
           READ PRICE-LIST
               INVALID KEY
                   DISPLAY OR-CODE " UNKNOWN"
               NOT INVALID KEY
                   PERFORM 2100-FILL
           END-READ.
           READ ORDER-FILE AT END SET NO-ORDERS TO TRUE.
       2100-FILL.
           IF OR-QTY > PR-STOCK
               DISPLAY OR-CODE " SHORT: WANT " OR-QTY " HAVE " PR-STOCK
           ELSE
               SUBTRACT OR-QTY FROM PR-STOCK
               REWRITE PR-REC
               COMPUTE W-EXT = OR-QTY * PR-PRICE
               ADD W-EXT TO W-TOT
               MOVE W-EXT TO W-OUT
               DISPLAY OR-CODE " x " OR-QTY W-OUT " LEFT " PR-STOCK
           END-IF.
