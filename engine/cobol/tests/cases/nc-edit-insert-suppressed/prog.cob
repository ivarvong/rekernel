       IDENTIFICATION DIVISION.
       PROGRAM-ID. INSZSUP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  E-ZS           PIC ZZ/ZZ/Z9.
       01  E-Z0           PIC ZZZ0ZZ9.
       01  E-ST           PIC **/**/*9.
       01  E-SB           PIC **B**B*9.
       PROCEDURE DIVISION.
       BEGIN.
           MOVE 120345 TO E-ZS.   DISPLAY "ZS 120345 [" E-ZS "]".
           MOVE 1203 TO E-ZS.     DISPLAY "ZS 1203   [" E-ZS "]".
           MOVE 0 TO E-ZS.        DISPLAY "ZS 0      [" E-ZS "]".
           MOVE 12345 TO E-Z0.    DISPLAY "Z0 12345  [" E-Z0 "]".
           MOVE 12 TO E-Z0.       DISPLAY "Z0 12     [" E-Z0 "]".
           MOVE 1203 TO E-ST.     DISPLAY "ST 1203   [" E-ST "]".
           MOVE 3 TO E-ST.        DISPLAY "ST 3      [" E-ST "]".
           MOVE 1203 TO E-SB.     DISPLAY "SB 1203   [" E-SB "]".
           STOP RUN.
