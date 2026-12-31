       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNCMP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  A             PIC 9(5) VALUE 1071.
       01  B             PIC 9(5) VALUE 462.
       01  T             PIC 9(5).
       01  N             PIC 9(4) VALUE 28.
       01  D             PIC 9(4).
       01  S             PIC 9(5).
       01  P             PIC 9(4).
       PROCEDURE DIVISION.
       MAIN.
           DISPLAY "GCD OF " A " AND " B WITH NO ADVANCING.
           PERFORM UNTIL FUNCTION MOD(A, B) = 0
               COMPUTE T = FUNCTION MOD(A, B)
               MOVE B TO A
               MOVE T TO B
           END-PERFORM.
           DISPLAY " IS " B.
           MOVE 0 TO S.
           PERFORM VARYING D FROM 1 BY 1 UNTIL D >= N
               IF FUNCTION REM(N, D) = ZERO ADD D TO S END-IF
           END-PERFORM.
           EVALUATE FUNCTION SIGN(S - N)
               WHEN 0 DISPLAY N " IS PERFECT"
               WHEN 1 DISPLAY N " IS ABUNDANT"
               WHEN -1 DISPLAY N " IS DEFICIENT"
           END-EVALUATE.
           DISPLAY "PRIMES:" WITH NO ADVANCING.
           PERFORM VARYING P FROM 2 BY 1 UNTIL P > 40
               PERFORM VARYING D FROM 2 BY 1
                   UNTIL D > FUNCTION SQRT(P) OR FUNCTION MOD(P, D) = 0
                   CONTINUE
               END-PERFORM
               IF D > FUNCTION SQRT(P)
                   DISPLAY " " P(3:2) WITH NO ADVANCING
               END-IF
           END-PERFORM.
           DISPLAY ".".
           STOP RUN.
