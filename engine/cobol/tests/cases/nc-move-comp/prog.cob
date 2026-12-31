       IDENTIFICATION DIVISION.
       PROGRAM-ID. MOVCOMP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  BIN-ITEMS.
           02  B4        PIC S9(4) COMP.
           02  B9        PIC S9(9) COMP.
           02  B18       PIC S9(18) COMP.
           02  BU4       PIC 9(4) COMP.
           02  BDEC      PIC S9(5)V99 COMP.
       01  D9            PIC S9(9).
       01  D5V3          PIC S9(5)V999.
       01  X6            PIC X(6).
       PROCEDURE DIVISION.
       MAIN SECTION.
       FIRST-ONE.
           MOVE 1234 TO B4.          DISPLAY "B4 1234      " B4.
           MOVE -1234 TO B4.         DISPLAY "B4 -1234     " B4.
           MOVE 123456 TO B9.        DISPLAY "B9 123456    " B9.
           MOVE B9 TO B4.            DISPLAY "B4 FROM B9   " B4.
           MOVE -987654321012345678 TO B18.
           DISPLAY "B18          " B18.
           MOVE B18 TO B9.           DISPLAY "B9 FROM B18  " B9.
           MOVE B9 TO BU4.           DISPLAY "BU4 FROM B9  " BU4.
           MOVE 12345.678 TO BDEC.   DISPLAY "BDEC         " BDEC.
           MOVE BDEC TO D5V3.        DISPLAY "D5V3         " D5V3.
           MOVE BDEC TO B4.          DISPLAY "B4 FROM BDEC " B4.
           MOVE B9 TO D9.            DISPLAY "D9 FROM B9   " D9.
           MOVE -0.05 TO BDEC.       DISPLAY "SMALL NEG    " BDEC.
           MOVE 42 TO BU4.
           MOVE BU4 TO X6.           DISPLAY "X6 FROM BU4  [" X6 "]".
           MOVE "0099" TO BU4.       DISPLAY "BU4 FROM LIT " BU4.
           STOP RUN.
