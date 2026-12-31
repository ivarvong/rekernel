       IDENTIFICATION DIVISION.
       PROGRAM-ID. ACLOOP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  IN-LINE        PIC X(40).
           88  FINISHED   VALUE "END" "end".
       01  LINES-SEEN     PIC 9(3) VALUE 0.
       01  WORDS-SEEN     PIC 9(3) VALUE 0.
       01  CHARS-SEEN     PIC 9(4) VALUE 0.
       01  CPOS           PIC 99.
       01  PREV-CH        PIC X.
       PROCEDURE DIVISION.
       MAIN.
           ACCEPT IN-LINE
           PERFORM UNTIL FINISHED
               ADD 1 TO LINES-SEEN
               MOVE SPACE TO PREV-CH
               PERFORM VARYING CPOS FROM 1 BY 1 UNTIL CPOS > 40
                   IF IN-LINE(CPOS:1) NOT = SPACE
                       ADD 1 TO CHARS-SEEN
                       IF PREV-CH = SPACE ADD 1 TO WORDS-SEEN END-IF
                   END-IF
                   MOVE IN-LINE(CPOS:1) TO PREV-CH
               END-PERFORM
               ACCEPT IN-LINE
           END-PERFORM
           DISPLAY "LINES " LINES-SEEN " WORDS " WORDS-SEEN
               " NON-BLANK " CHARS-SEEN
           STOP RUN.
