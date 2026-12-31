       IDENTIFICATION DIVISION.
       PROGRAM-ID. FLOATSGN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  VALUES-IN.
           02  VI          PIC S9(4)V99 OCCURS 7 TIMES.
       01  N               PIC 99.
       01  FP1             PIC +++,++9.99.
       01  FP2             PIC +(5).++.
       01  FM1             PIC ---,--9.99.
       01  FM2             PIC -(5).--.
       01  FM3             PIC --9.
       PROCEDURE DIVISION.
       SET-UP.
           MOVE 1234.56  TO VI(1).
           MOVE -1234.56 TO VI(2).
           MOVE 12       TO VI(3).
           MOVE -12      TO VI(4).
           MOVE 0.5      TO VI(5).
           MOVE -0.5     TO VI(6).
           MOVE 0        TO VI(7).
       LOOP-PART.
           PERFORM SHOW-ONE VARYING N FROM 1 BY 1 UNTIL N > 7.
           STOP RUN.
       SHOW-ONE.
           MOVE VI(N) TO FP1. MOVE VI(N) TO FP2. MOVE VI(N) TO FM1.
           MOVE VI(N) TO FM2. MOVE VI(N) TO FM3.
           DISPLAY N " " VI(N).
           DISPLAY "   +++,++9.99 [" FP1 "]".
           DISPLAY "   +(5).++    [" FP2 "]".
           DISPLAY "   ---,--9.99 [" FM1 "]".
           DISPLAY "   -(5).--    [" FM2 "]".
           DISPLAY "   --9        [" FM3 "]".
