       IDENTIFICATION DIVISION.
       PROGRAM-ID. BWZ.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  A1        PIC 9(4)        BLANK WHEN ZERO.
       01  A2        PIC ZZ9.99      BLANK WHEN ZERO.
       01  A3        PIC $$,$$9.99-  BLANK ZERO.
       01  A4        PIC 99/99/99    BLANK WHEN ZEROS.
       01  A5        PIC +++9        BLANK WHEN ZEROES.
       01  SRC       PIC S9(6)V999.
       PROCEDURE DIVISION.
       P.
           MOVE 0 TO SRC PERFORM Q
           MOVE 10.5 TO SRC PERFORM Q
           MOVE -10.5 TO SRC PERFORM Q
           MOVE 0.004 TO SRC PERFORM Q
           MOVE 1000000 TO SRC PERFORM Q
           MOVE 100000 TO SRC PERFORM Q
           STOP RUN.
       Q.
           MOVE SRC TO A1 A2 A3 A4 A5
           DISPLAY SRC " [" A1 "] [" A2 "] [" A3 "] [" A4 "] [" A5 "]".
