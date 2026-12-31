       IDENTIFICATION DIVISION.
       PROGRAM-ID. INTERMED.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  X1       PIC S9(15) VALUE 999999999999999.
       01  X2       PIC S9(15) VALUE 888888888888888.
       01  X3       PIC S9(15) COMP-3 VALUE 777777777777777.
       01  R1       PIC S9(15)V999.
       01  R2       PIC S9(4)V9(10).
       01  FACT     PIC 9(18).
       01  PCT      PIC 9(3)V9(6).
       PROCEDURE DIVISION.
       CALC-PARA.
           COMPUTE R1 = X1 * X2 / X2.
           DISPLAY "X1 * X2 / X2        " R1.
           COMPUTE R1 = (X1 * X2 - X1 * X3) / 111111111111111.
           DISPLAY "DIFFERENCE / 1S     " R1.
           COMPUTE R1 = X1 * X2 * X3 / X2 / X3.
           DISPLAY "THREE FACTORS       " R1.
           COMPUTE R2 = 1 / 3 * 3.
           DISPLAY "1 / 3 * 3           " R2.
           COMPUTE R2 ROUNDED = 1 / 3 * 3.
           DISPLAY "ROUNDED             " R2.
           COMPUTE R2 = 22 / 7.
           DISPLAY "22 / 7              " R2.
           COMPUTE R2 = 1 / 7 + 1 / 7 + 1 / 7.
           DISPLAY "THREE SEVENTHS      " R2.
           COMPUTE FACT = 2 * 3 * 4 * 5 * 6 * 7 * 8 * 9 * 10 * 11
               * 12 * 13 * 14 * 15 * 16 * 17 * 18.
           DISPLAY "18 FACTORIAL        " FACT.
           COMPUTE PCT = X3 / X1 * 100.
           DISPLAY "PERCENT             " PCT.
           COMPUTE PCT ROUNDED = 100 * X3 / X1.
           DISPLAY "PERCENT ROUNDED     " PCT.
           STOP RUN.
