       IDENTIFICATION DIVISION.
       PROGRAM-ID. INTFUNC.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  X         PIC S9(3)V9.
       01  R1        PIC S9(4).
       01  R2        PIC S9(4).
       01  R3        PIC S9(4).
       01  R4        PIC S9(4).
       01  R5        PIC S9(4)V9.
       PROCEDURE DIVISION.
       MAIN.
           MOVE 7.5 TO X. PERFORM CALC.
           MOVE -7.5 TO X. PERFORM CALC.
           MOVE -8 TO X. PERFORM CALC.
           MOVE 0.4 TO X. PERFORM CALC.
           COMPUTE R1 = FUNCTION MOD(-11 5).
           COMPUTE R2 = FUNCTION REM(-11 5).
           COMPUTE R3 = FUNCTION MOD(11 -5).
           COMPUTE R4 = FUNCTION REM(11 -5).
           DISPLAY "MOD REM " R1 " " R2 " " R3 " " R4.
           COMPUTE R5 = FUNCTION MAX(3 -9 7.5 2)
               - FUNCTION MIN(3 -9 7.5).
           DISPLAY "MAX - MIN " R5.
           COMPUTE R1 = FUNCTION SUM(1 2 3 4) * 2.
           DISPLAY "SUM * 2   " R1.
           STOP RUN.
       CALC.
           COMPUTE R1 = FUNCTION INTEGER(X).
           COMPUTE R2 = FUNCTION INTEGER-PART(X).
           COMPUTE R3 ROUNDED = X.
           COMPUTE R5 = FUNCTION ABS(X).
           DISPLAY X " FLOOR " R1 " PART " R2 " ROUND " R3 " ABS " R5.
