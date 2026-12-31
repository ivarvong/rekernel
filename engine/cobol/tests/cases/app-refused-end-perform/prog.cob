       IDENTIFICATION DIVISION.
       PROGRAM-ID. WAREHOUS.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  STOCK-TABLE.
           05  STOCK-QTY           PIC 9(4) OCCURS 5 VALUE 25.
       01  I                       PIC 9.
       01  STOCK-SUM               PIC 9(6) VALUE 0.
       01  LOWEST                  PIC 9(4) VALUE 9999.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM CHANGE-STOCK.
           PERFORM SUM-STOCK.
           DISPLAY "SUM " STOCK-SUM " LOWEST " LOWEST.
           STOP RUN.
       CHANGE-STOCK.
           MOVE 40 TO STOCK-QTY (2).
           MOVE 3 TO STOCK-QTY (4).
       SUM-STOCK.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 5
               ADD STOCK-QTY (I) TO STOCK-SUM
               IF STOCK-QTY (I) < LOWEST
                   MOVE STOCK-QTY (I) TO LOWEST
               END-IF.
       PRINT-STOCK.
           DISPLAY "PRINTED".
