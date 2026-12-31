       IDENTIFICATION DIVISION.
       PROGRAM-ID. RANGES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  DEPTH     PIC 9 VALUE 0.
       01  TRACE-LN  PIC X(40) VALUE SPACES.
       01  TP        PIC 99 VALUE 1.
       PROCEDURE DIVISION.
       TOP-PARA.
           PERFORM P-A THRU P-E.
           PERFORM SHOW-TRACE.
           PERFORM P-B.
           PERFORM SHOW-TRACE.
           PERFORM P-C THRU P-D 2 TIMES.
           PERFORM SHOW-TRACE.
           DISPLAY "FALLING THROUGH".
       P-A.
           MOVE "A" TO TRACE-LN(TP:1). ADD 1 TO TP.
           PERFORM P-C.
       P-B.
           MOVE "B" TO TRACE-LN(TP:1). ADD 1 TO TP.
           PERFORM P-D 2 TIMES.
       P-C.
           MOVE "C" TO TRACE-LN(TP:1). ADD 1 TO TP.
       P-D.
           MOVE "D" TO TRACE-LN(TP:1). ADD 1 TO TP.
       P-E.
           EXIT.
       P-LAST.
           PERFORM SHOW-TRACE.
           STOP RUN.
       SHOW-TRACE.
           DISPLAY "TRACE " TRACE-LN.
           MOVE SPACES TO TRACE-LN.
           MOVE 1 TO TP.
