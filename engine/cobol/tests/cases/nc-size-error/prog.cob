       IDENTIFICATION DIVISION.
       PROGRAM-ID. SIZERR.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  N2          PIC 99      VALUE 95.
       01  N3          PIC 9(3)    VALUE 500.
       01  S4          PIC S9(4)   VALUE 1.
       01  D2          PIC 9V99    VALUE 9.99.
       PROCEDURE DIVISION.
       TESTS.
           ADD 4 TO N2 ON SIZE ERROR DISPLAY "1 OVERFLOW"
               NOT ON SIZE ERROR DISPLAY "1 FITS".
           DISPLAY "N2 " N2.
           ADD 1 TO N2 ON SIZE ERROR DISPLAY "2 OVERFLOW"
               NOT ON SIZE ERROR DISPLAY "2 FITS".
           DISPLAY "N2 " N2.
           MULTIPLY 3 BY N3
               ON SIZE ERROR DISPLAY "3 OVERFLOW".
           DISPLAY "N3 " N3.
           ADD 1 TO N2 N3 S4
               ON SIZE ERROR DISPLAY "4 ONE OF THEM OVERFLOWS"
           END-ADD.
           DISPLAY "N2 " N2 " N3 " N3 " S4 " S4.
           DIVIDE N3 BY 0 GIVING S4
               ON SIZE ERROR DISPLAY "5 ZERO DIVIDE"
               NOT ON SIZE ERROR DISPLAY "5 NO ERROR"
           END-DIVIDE.
           DISPLAY "S4 " S4.
           COMPUTE D2 ROUNDED = D2 + 0.005
               SIZE ERROR DISPLAY "6 ROUNDING OVERFLOWS"
           END-COMPUTE.
           DISPLAY "D2 " D2.
           COMPUTE D2 = D2 + 0.005
               SIZE ERROR DISPLAY "7 OVERFLOW"
               NOT SIZE ERROR DISPLAY "7 TRUNCATION IS NO SIZE ERROR"
           END-COMPUTE.
           DISPLAY "D2 " D2.
           SUBTRACT 20000 FROM S4
               ON SIZE ERROR DISPLAY "8 NEGATIVE OVERFLOW".
           DISPLAY "S4 " S4.
           STOP RUN.
