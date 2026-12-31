       IDENTIFICATION DIVISION.
       PROGRAM-ID. SIZEBIN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  CB            PIC S9(4) COMP   VALUE 9000.
       01  CN            PIC S9(4) COMP-5 VALUE 9000.
       01  CP            PIC S9(3) COMP-3 VALUE 900.
       01  CE            PIC ZZ9.
       01  STEP-NO       PIC 9 VALUE 0.
       PROCEDURE DIVISION.
       0000-MAIN.
           MOVE 111 TO CE
           PERFORM 1000-GROW 3 TIMES
           STOP RUN.
       1000-GROW.
           ADD 1 TO STEP-NO
           DISPLAY "STEP " STEP-NO
           ADD 999 TO CB
               ON SIZE ERROR DISPLAY "  COMP OVERFLOW"
               NOT ON SIZE ERROR DISPLAY "  COMP OK"
           END-ADD
           MULTIPLY 2 BY CN
               ON SIZE ERROR DISPLAY "  COMP-5 OVERFLOW"
               NOT ON SIZE ERROR DISPLAY "  COMP-5 OK"
           END-MULTIPLY
           ADD 50 TO CP
               ON SIZE ERROR DISPLAY "  COMP-3 OVERFLOW"
               NOT ON SIZE ERROR DISPLAY "  COMP-3 OK"
           END-ADD
           COMPUTE CE = CP + STEP-NO * 25
               ON SIZE ERROR DISPLAY "  EDITED OVERFLOW"
               NOT ON SIZE ERROR DISPLAY "  EDITED OK"
           END-COMPUTE
           DISPLAY "  " CB " " CN " " CP " " CE.
