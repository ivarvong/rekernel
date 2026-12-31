       IDENTIFICATION DIVISION.
       PROGRAM-ID. LITMOVE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  NX     PIC X(7).
       01  N9     PIC 9(3)V9(2).
       01  NS     PIC S9(3)V9(2) SIGN TRAILING SEPARATE.
       01  NP     PIC S9(3)V9(2) COMP-3.
       01  NE     PIC +ZZ9.99.
       PROCEDURE DIVISION.
       LITERALS.
           MOVE 1.005 TO N9 NS NP NE.
           DISPLAY "1.005   " N9 " " NS " " NP " " NE.
           MOVE -1.999 TO N9 NS NP NE.
           DISPLAY "-1.999  " N9 " " NS " " NP " " NE.
           MOVE 1234.5678 TO N9 NS NP NE.
           DISPLAY "1234.5678 " N9 " " NS " " NP " " NE.
           MOVE "12" TO NX N9 NS NP NE.
           DISPLAY "'12'    [" NX "] " N9 " " NS " " NP " " NE.
           MOVE .5 TO N9 NS NP NE.
           DISPLAY ".5      " N9 " " NS " " NP " " NE.
           MOVE +100 TO NX N9 NS NP NE.
           DISPLAY "+100    [" NX "] " N9 " " NS " " NP " " NE.
           MOVE ZERO TO NX N9 NS NP NE.
           DISPLAY "ZERO    [" NX "] " N9 " " NS " " NP " " NE.
           MOVE ALL "9" TO NX N9.
           DISPLAY "ALL 9   [" NX "] " N9.
           MOVE X"414243" TO NX.
           DISPLAY "HEX     [" NX "]".
           STOP RUN.
