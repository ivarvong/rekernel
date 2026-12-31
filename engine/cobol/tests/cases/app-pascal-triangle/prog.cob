       IDENTIFICATION DIVISION.
       PROGRAM-ID. NUMFUN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       77  ROW-NO                  PIC 99      COMP-3.
       77  K                       PIC 99      COMP-3.
       77  START-COL               PIC 99.
       77  N                       PIC 9(5)    COMP-3.
       77  D                       PIC 9(5)    COMP-3.
       77  Q                       PIC 9(5)    COMP-3.
       77  R                       PIC 9(5)    COMP-3.
       77  DIVISOR-SUM             PIC 9(7)    COMP-3.
       77  OTHER-SUM               PIC 9(7)    COMP-3.
       77  SUBJECT-N               PIC 9(5)    COMP-3.
       77  DIAGONAL                PIC 9(9)    COMP-3.
       77  ROW-SUM                 PIC 9(9)    COMP-3.
       77  EDIT-5                  PIC ZZZZ9.
       77  EDIT-9                  PIC Z(8)9.
       01  TRIANGLE.
           05  T-ROW               OCCURS 16 TIMES.
               10  T               PIC 9(7)    COMP-3 OCCURS 16 TIMES.
       01  PRINT-LINE              PIC X(60).
       01  FIB-LINE                PIC X(70).
       01  FP                      PIC 99.
       01  ABUNDANT                PIC 9(4) VALUE 0.
       PROCEDURE DIVISION.
       A. PERFORM MAKE-TRIANGLE VARYING ROW-NO FROM 1 BY 1
              UNTIL ROW-NO > 16.
           PERFORM PRINT-ROW VARYING ROW-NO FROM 1 BY 1 UNTIL ROW-NO >
               10.
           PERFORM ROW-SUMS VARYING ROW-NO FROM 4 BY 4 UNTIL ROW-NO >
               16.
           MOVE SPACES TO FIB-LINE.
           MOVE 1 TO FP.
           PERFORM ONE-FIBONACCI VARYING ROW-NO FROM 1 BY 1
               UNTIL ROW-NO > 16.
           DISPLAY FIB-LINE.
           PERFORM PERFECT-OR-NOT VARYING N FROM 2 BY 1 UNTIL N > 1300.
           DISPLAY "ABUNDANT UP TO 1300: " ABUNDANT.
           STOP RUN.
       MAKE-TRIANGLE.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 16
               MOVE 0 TO T (ROW-NO, K)
               IF K = 1 OR K = ROW-NO MOVE 1 TO T (ROW-NO, K)
               ELSE IF K < ROW-NO
                   ADD T (ROW-NO - 1, K - 1) T (ROW-NO - 1, K)
                       GIVING T (ROW-NO, K)
               END-IF END-IF
           END-PERFORM.
       PRINT-ROW.
           MOVE SPACES TO PRINT-LINE.
           COMPUTE START-COL = 28 - 5 * ROW-NO / 2.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > ROW-NO
               MOVE T (ROW-NO, K) TO EDIT-5
               MOVE EDIT-5 TO PRINT-LINE (START-COL:5)
               ADD 5 TO START-COL
           END-PERFORM.
           DISPLAY PRINT-LINE.
       ROW-SUMS.
           MOVE 0 TO ROW-SUM.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > ROW-NO
               ADD T (ROW-NO, K) TO ROW-SUM
           END-PERFORM.
           MOVE ROW-SUM TO EDIT-9.
           DISPLAY "ROW " ROW-NO " SUM " EDIT-9.
       ONE-FIBONACCI.
           MOVE 0 TO DIAGONAL.
           MOVE ROW-NO TO D.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > D
               ADD T (D, K) TO DIAGONAL
               SUBTRACT 1 FROM D
               IF D = 0 EXIT PERFORM END-IF
           END-PERFORM.
           MOVE DIAGONAL TO EDIT-5.
           MOVE 0 TO Q.
           INSPECT EDIT-5 TALLYING Q FOR LEADING SPACES.
           STRING EDIT-5 (Q + 1:) " " DELIMITED BY SIZE
               INTO FIB-LINE POINTER FP.
       PERFECT-OR-NOT.
           MOVE N TO SUBJECT-N.
           PERFORM SUM-DIVISORS.
           MOVE DIVISOR-SUM TO OTHER-SUM.
           IF DIVISOR-SUM = N
               MOVE N TO EDIT-5
               DISPLAY EDIT-5 " IS PERFECT".
           IF DIVISOR-SUM > N
               ADD 1 TO ABUNDANT
               MOVE DIVISOR-SUM TO SUBJECT-N
               PERFORM SUM-DIVISORS
               IF DIVISOR-SUM = N
                   MOVE N TO EDIT-5
                   MOVE OTHER-SUM TO EDIT-9
                   DISPLAY EDIT-5 " IS AMICABLE WITH" EDIT-9.
       SUM-DIVISORS.
           MOVE 1 TO DIVISOR-SUM.
           PERFORM VARYING D FROM 2 BY 1 UNTIL D * D > SUBJECT-N
               DIVIDE SUBJECT-N BY D GIVING Q REMAINDER R
               IF R = 0
                   ADD D TO DIVISOR-SUM
                   IF Q NOT = D ADD Q TO DIVISOR-SUM END-IF
               END-IF
           END-PERFORM.
