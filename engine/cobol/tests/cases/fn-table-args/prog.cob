       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNTARG.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  GRID.
           05  GROW          OCCURS 3 TIMES INDEXED BY RX.
               10  GCOL      PIC S9(3) OCCURS 4 TIMES INDEXED BY CX.
       01  SUB-1             PIC 9.
       01  ANS               PIC S9(5)V99.
       01  SHO               PIC -(5)9.99.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING RX FROM 1 BY 1 UNTIL RX > 3
               AFTER CX FROM 1 BY 1 UNTIL CX > 4
               SET SUB-1 TO CX
               COMPUTE GCOL(RX, CX) = SUB-1 * 10
               SET SUB-1 TO RX
               SUBTRACT SUB-1 FROM GCOL(RX, CX)
           END-PERFORM.
           SET RX TO 2. SET CX TO 1. MOVE 2 TO SUB-1.
           COMPUTE ANS = FUNCTION SUM(GCOL(RX, CX) GCOL(RX, CX + 1)
               GCOL(RX, CX + 2) GCOL(RX, 4)).
           MOVE ANS TO SHO. DISPLAY "ROW 2       " SHO.
           COMPUTE ANS = FUNCTION MAX(GCOL(1, SUB-1)
               GCOL(SUB-1, SUB-1) GCOL(SUB-1 + 1, SUB-1)).
           MOVE ANS TO SHO. DISPLAY "MAX COL 2   " SHO.
           COMPUTE ANS = FUNCTION MEAN(GCOL(1, 1) GCOL(2, 1)
               GCOL(3, 1)).
           MOVE ANS TO SHO. DISPLAY "MEAN COL 1  " SHO.
           COMPUTE ANS = FUNCTION RANGE(GCOL(1, 4) GCOL(3, 1)) / 2.
           MOVE ANS TO SHO. DISPLAY "HALF RANGE  " SHO.
           COMPUTE ANS = FUNCTION MOD(GCOL(RX + 1, CX + 3), 5).
           MOVE ANS TO SHO. DISPLAY "MOD         " SHO.
           STOP RUN.
