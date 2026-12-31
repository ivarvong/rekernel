       IDENTIFICATION DIVISION.
       PROGRAM-ID. TABCOND.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  T1.
           05  E1      PIC S9(2) OCCURS 5 TIMES.
       01  T2.
           05  E2      PIC S9(4)V9 COMP-3 OCCURS 5 TIMES.
       01  T3.
           05  E3      PIC S9(2) OCCURS 5 TIMES.
       01  N           PIC 9.
       01  EQ          PIC 9 VALUE 0.
       01  LO          PIC 9 VALUE 0.
       01  HI          PIC 9 VALUE 0.
       01  BIG         PIC S9(4)V9.
       01  SMALL       PIC S9(4)V9.
       PROCEDURE DIVISION.
       FILL-AND-TEST.
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 5
               COMPUTE E1(N) = 7 - N * 3
               COMPUTE E2(N) = N * 1.5 - 4
           END-PERFORM.
           MOVE T1 TO T3.
           IF T1 = T3 DISPLAY "GROUPS EQUAL".
           ADD 1 TO E3(5).
           IF T1 NOT = T3 DISPLAY "GROUPS DIFFER".
           MOVE -9999 TO BIG. MOVE 9999 TO SMALL.
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 5
               EVALUATE TRUE
                   WHEN E1(N) = E2(N) ADD 1 TO EQ
                   WHEN E1(N) < E2(N) ADD 1 TO LO
                   WHEN OTHER ADD 1 TO HI
               END-EVALUATE
               IF E2(N) > BIG MOVE E2(N) TO BIG END-IF
               IF E1(N) < SMALL MOVE E1(N) TO SMALL END-IF
               DISPLAY N " " E1(N) " " E2(N)
           END-PERFORM.
           DISPLAY "EQUAL " EQ " LOWER " LO " HIGHER " HI.
           DISPLAY "MAX " BIG " MIN " SMALL.
           IF E1(1) > 0 AND E1(5) < 0 DISPLAY "SIGNS AS EXPECTED".
           STOP RUN.
