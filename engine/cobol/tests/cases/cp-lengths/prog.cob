       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPLEN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       COPY "stack.cpy" REPLACING ==STACK== BY ==INT-STACK==
           ==DEPTH-MAX== BY ==5== ==ELEM-PIC== BY ==PIC S9(3)==.
       COPY "stack.cpy" REPLACING ==STACK== BY ==CHAR-S==
           ==DEPTH-MAX== BY ==20== ==ELEM-PIC== BY ==PIC X==.
       01  I            PIC 99.
       01  TXT          PIC X(11) VALUE "PUSH-DOWN.".
       PROCEDURE DIVISION.
       MAIN.
           MOVE 0 TO TOP-PTR OF INT-STACK TOP-PTR OF CHAR-S.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 11
               ADD 1 TO TOP-PTR OF CHAR-S
               MOVE TXT(I:1) TO ELEM OF CHAR-S (I)
           END-PERFORM.
           PERFORM UNTIL TOP-PTR OF CHAR-S = 0
               DISPLAY ELEM OF CHAR-S (TOP-PTR OF CHAR-S)
                   WITH NO ADVANCING
               SUBTRACT 1 FROM TOP-PTR OF CHAR-S
           END-PERFORM.
           DISPLAY "<".
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 5
               COMPUTE ELEM OF INT-STACK (I) = I * -11
           END-PERFORM.
           DISPLAY ELEM OF INT-STACK (5) ELEM OF INT-STACK (1).
           DISPLAY FUNCTION LENGTH(INT-STACK) "/"
               FUNCTION LENGTH(CHAR-S).
           STOP RUN.
