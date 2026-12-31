       IDENTIFICATION DIVISION.
       PROGRAM-ID. NEXTSENT.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  V    PIC 9.
       PROCEDURE DIVISION.
       CHECK.
           PERFORM TRY-V VARYING V FROM 1 BY 1 UNTIL V > 3.
           STOP RUN.
       TRY-V.
           DISPLAY "V IS " V.
           IF V = 1
               NEXT SENTENCE
           ELSE
               DISPLAY "  NOT ONE".
           DISPLAY "  SENTENCE TWO".
           IF V = 2
               CONTINUE
           ELSE
               DISPLAY "  NOT TWO"
           END-IF
           DISPLAY "  SAME SENTENCE AFTER END-IF".
           IF V < 3
               IF V = 1 NEXT SENTENCE
               ELSE DISPLAY "  INNER ELSE"
           ELSE DISPLAY "  OUTER ELSE".
           DISPLAY "  LAST SENTENCE".
