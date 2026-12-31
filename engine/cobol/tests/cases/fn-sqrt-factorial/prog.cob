       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNSQRT.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  X         PIC 9(5)V99.
       01  R         PIC 9(5)V9(6).
       01  E         PIC Z(4)9.9(6).
       01  F         PIC 9(18).
       01  FE        PIC Z(17)9.
       01  N         PIC 99.
       PROCEDURE DIVISION.
       MAIN.
           COMPUTE R = FUNCTION SQRT(144).
           MOVE R TO E. DISPLAY "SQRT 144  " E.
           COMPUTE R ROUNDED = FUNCTION SQRT(2).
           MOVE R TO E. DISPLAY "SQRT 2    " E.
           MOVE 0.25 TO X.
           COMPUTE R = FUNCTION SQRT(X).
           MOVE R TO E. DISPLAY "SQRT .25  " E.
           COMPUTE R = FUNCTION SQRT(0).
           MOVE R TO E. DISPLAY "SQRT 0    " E.
           COMPUTE R ROUNDED = FUNCTION SQRT(3 ** 2 + 4 ** 2).
           MOVE R TO E. DISPLAY "HYPOTENUSE" E.
           COMPUTE R ROUNDED = (1 + FUNCTION SQRT(5)) / 2.
           MOVE R TO E. DISPLAY "GOLDEN    " E.
           PERFORM VARYING N FROM 0 BY 3 UNTIL N > 18
               COMPUTE F = FUNCTION FACTORIAL(N)
               MOVE F TO FE
               DISPLAY N "! " FE
           END-PERFORM.
           COMPUTE F = FUNCTION FACTORIAL(6) / FUNCTION FACTORIAL(4).
           MOVE F TO FE. DISPLAY "6!/4!" FE.
           STOP RUN.
