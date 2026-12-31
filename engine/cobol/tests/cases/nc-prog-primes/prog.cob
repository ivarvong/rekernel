       IDENTIFICATION DIVISION.
       PROGRAM-ID. PRIMES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SIEVE.
           05  MARK        PIC X OCCURS 300 TIMES VALUE "P".
               88  IS-PRIME VALUE "P".
       01  I               PIC 9(4) COMP.
       01  J               PIC 9(4) COMP.
       01  FOUND           PIC 9(3) VALUE 0.
       01  OUT-LINE        PIC X(50) VALUE SPACES.
       01  COLM             PIC 99 VALUE 1.
       01  ED              PIC ZZZZ9.
       PROCEDURE DIVISION.
       MAIN-PARA.
           MOVE "N" TO MARK(1).
           PERFORM CROSS-OUT VARYING I FROM 2 BY 1 UNTIL I * I > 300.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 300
               IF IS-PRIME(I)
                   ADD 1 TO FOUND
                   MOVE I TO ED
                   MOVE ED TO OUT-LINE(COLM:5)
                   ADD 5 TO COLM
                   IF COLM > 50 PERFORM FLUSH-LINE END-IF
               END-IF
           END-PERFORM.
           IF COLM > 1 PERFORM FLUSH-LINE.
           DISPLAY "PRIMES UP TO 300: " FOUND.
           STOP RUN.
       CROSS-OUT.
           IF IS-PRIME(I)
               COMPUTE J = I * I
               PERFORM UNTIL J > 300
                   MOVE "N" TO MARK(J)
                   ADD I TO J
               END-PERFORM
           END-IF.
       FLUSH-LINE.
           DISPLAY OUT-LINE.
           MOVE SPACES TO OUT-LINE.
           MOVE 1 TO COLM.
