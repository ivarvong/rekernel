       IDENTIFICATION DIVISION.
       PROGRAM-ID. FIBO.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PREV        PIC 9(18) VALUE 0.
       01  CURR        PIC 9(18) VALUE 1.
       01  NEXT-ONE    PIC 9(18).
       01  N           PIC 9(3) VALUE 1.
       01  STOP-FLAG   PIC X VALUE "N".
           88  FINISHED VALUE "Y".
       01  ED          PIC ZZZ,ZZZ,ZZZ,ZZZ,ZZZ,ZZ9.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM UNTIL FINISHED
               IF N < 6 OR FUNCTION MOD(N 10) = 0 OR N > 85
                   MOVE CURR TO ED
                   DISPLAY N " " ED
               END-IF
               ADD PREV CURR GIVING NEXT-ONE
                   ON SIZE ERROR SET FINISHED TO TRUE
                   NOT ON SIZE ERROR
                       MOVE CURR TO PREV
                       MOVE NEXT-ONE TO CURR
                       ADD 1 TO N
               END-ADD
           END-PERFORM.
           DISPLAY "LAST THAT FITS: " N.
           STOP RUN.
