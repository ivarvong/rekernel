       IDENTIFICATION DIVISION.
       PROGRAM-ID. MOVENUM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       77  A-IN        PIC 9(5)V99   VALUE 12345.67.
       77  R1          PIC 9(3).
       77  R2          PIC 9(3)V9.
       77  R3          PIC 9(8)V999.
       77  R4          PIC V99.
       77  R5          PIC 9(5).
       77  B-IN        PIC 9(3)      VALUE 7.
       77  C-IN        PIC 9V9(4)    VALUE 3.1415.
       PROCEDURE DIVISION.
       BEGIN.
           MOVE A-IN TO R1 R2 R3 R4 R5
           DISPLAY "9(3)      " R1
           DISPLAY "9(3)V9    " R2
           DISPLAY "9(8)V999  " R3
           DISPLAY "V99       " R4
           DISPLAY "9(5)      " R5
           MOVE B-IN TO R1 R2 R3 R4 R5
           DISPLAY "7 9(3)    " R1
           DISPLAY "7 9(3)V9  " R2
           DISPLAY "7 9(8)V999 " R3
           DISPLAY "7 V99     " R4
           DISPLAY "7 9(5)    " R5
           MOVE C-IN TO R1 R2 R3 R4 R5
           DISPLAY "PI 9(3)   " R1
           DISPLAY "PI 9(3)V9 " R2
           DISPLAY "PI 9(8)V999 " R3
           DISPLAY "PI V99    " R4
           DISPLAY "PI 9(5)   " R5
           MOVE 99999.999 TO R1 R2 R4
           DISPLAY "LIT 9(3)  " R1
           DISPLAY "LIT 9(3)V9 " R2
           DISPLAY "LIT V99   " R4
           MOVE 0 TO R3
           DISPLAY "ZERO      " R3
           STOP RUN.
