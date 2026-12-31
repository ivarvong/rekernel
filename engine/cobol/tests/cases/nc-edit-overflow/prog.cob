       IDENTIFICATION DIVISION.
       PROGRAM-ID. EDTRUNC.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  BIG            PIC S9(7)V999 VALUE -1203004.567.
       01  E-1            PIC ZZ9.
       01  E-2            PIC Z,ZZ9.9.
       01  E-3            PIC $$9.99.
       01  E-4            PIC --9.99.
       01  E-5            PIC ***.
       01  E-6            PIC +9.9.
       01  E-7            PIC ZZZZ.
       PROCEDURE DIVISION.
           MOVE BIG TO E-1 E-2 E-3 E-4 E-5 E-6 E-7.
           DISPLAY "ZZ9     [" E-1 "]".
           DISPLAY "Z,ZZ9.9 [" E-2 "]".
           DISPLAY "$$9.99  [" E-3 "]".
           DISPLAY "--9.99  [" E-4 "]".
           DISPLAY "***     [" E-5 "]".
           DISPLAY "+9.9    [" E-6 "]".
           DISPLAY "ZZZZ    [" E-7 "]".
           MOVE 5000 TO BIG.
           MOVE BIG TO E-1 E-2 E-3 E-4 E-5 E-6.
           DISPLAY "ZZ9     [" E-1 "]".
           DISPLAY "Z,ZZ9.9 [" E-2 "]".
           DISPLAY "$$9.99  [" E-3 "]".
           DISPLAY "--9.99  [" E-4 "]".
           DISPLAY "***     [" E-5 "]".
           DISPLAY "+9.9    [" E-6 "]".
           STOP RUN.
