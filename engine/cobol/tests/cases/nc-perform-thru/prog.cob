       IDENTIFICATION DIVISION.
       PROGRAM-ID. PERFTHRU.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       77  COUNTER     PIC 9(3) VALUE 0.
       77  TIMES-N     PIC 9(2) VALUE 3.
       77  SKIP-FLAG   PIC X VALUE "N".
       PROCEDURE DIVISION.
       0000-START.
           PERFORM 1000-A.
           DISPLAY "AFTER ONE  " COUNTER.
           PERFORM 1000-A THRU 1000-EXIT.
           DISPLAY "AFTER THRU " COUNTER.
           PERFORM 1000-A THROUGH 1000-C 2 TIMES.
           DISPLAY "AFTER 2    " COUNTER.
           PERFORM 1000-C TIMES-N TIMES.
           DISPLAY "AFTER N    " COUNTER.
           MOVE 0 TO TIMES-N.
           PERFORM 1000-C TIMES-N TIMES.
           DISPLAY "AFTER 0    " COUNTER.
           MOVE "Y" TO SKIP-FLAG.
           PERFORM 1000-A THRU 1000-EXIT.
           DISPLAY "SKIPPED    " COUNTER.
           GO TO 9000-END.
       1000-A.
           ADD 1 TO COUNTER.
           IF SKIP-FLAG = "Y" GO TO 1000-EXIT.
       1000-B.
           ADD 10 TO COUNTER.
       1000-C.
           ADD 100 TO COUNTER.
       1000-EXIT.
           EXIT.
       9000-END.
           DISPLAY "END        " COUNTER.
           STOP RUN.
