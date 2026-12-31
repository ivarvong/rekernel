       IDENTIFICATION DIVISION.
       PROGRAM-ID. NESTIF.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  P        PIC 9.
       01  Q        PIC 9.
       01  RESULT   PIC X(12).
       PROCEDURE DIVISION.
       DRIVER.
           PERFORM VARYING P FROM 0 BY 1 UNTIL P > 2
               PERFORM VARYING Q FROM 0 BY 1 UNTIL Q > 2
                   PERFORM CLASSIFY
                   DISPLAY P " " Q " " RESULT
               END-PERFORM
           END-PERFORM.
           MOVE 5 TO P.
           IF P = 5 NEXT SENTENCE ELSE DISPLAY "NOT FIVE".
           DISPLAY "AFTER NEXT SENTENCE".
           IF P = 5 CONTINUE ELSE DISPLAY "NOT FIVE" END-IF
           DISPLAY "AFTER CONTINUE".
           IF P = 5 IF Q = 9 DISPLAY "NINE" ELSE DISPLAY "INNER ELSE".
           IF P = 4 IF Q = 9 DISPLAY "NINE" ELSE DISPLAY "WRONG".
           IF P = 4
               IF Q = 9 DISPLAY "NINE" ELSE DISPLAY "WRONG" END-IF
           ELSE
               DISPLAY "OUTER ELSE"
           END-IF.
           STOP RUN.
       CLASSIFY.
           IF P = 0
               IF Q = 0
                   MOVE "BOTH ZERO" TO RESULT
               ELSE
                   IF Q > 1
                       MOVE "Q LARGE" TO RESULT
                   ELSE
                       MOVE "Q ONE" TO RESULT
                   END-IF
               END-IF
           ELSE
               IF P = Q
                   MOVE "EQUAL" TO RESULT
               ELSE IF P > Q
                   MOVE "P GREATER" TO RESULT
               ELSE
                   MOVE "Q GREATER" TO RESULT.
