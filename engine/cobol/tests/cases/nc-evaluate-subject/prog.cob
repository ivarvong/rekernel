       IDENTIFICATION DIVISION.
       PROGRAM-ID. EVALSUB.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SCORE      PIC S9(3).
       01  LETTER     PIC X.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM GRADE-IT VARYING SCORE FROM -10 BY 17
               UNTIL SCORE > 110.
           MOVE "b" TO LETTER PERFORM LETTER-KIND.
           MOVE "E" TO LETTER PERFORM LETTER-KIND.
           MOVE "7" TO LETTER PERFORM LETTER-KIND.
           MOVE "?" TO LETTER PERFORM LETTER-KIND.
           STOP RUN.
       GRADE-IT.
           EVALUATE SCORE
               WHEN 90 THRU 100
                   DISPLAY SCORE " A"
               WHEN 80 THROUGH 89
                   DISPLAY SCORE " B"
               WHEN 58
               WHEN 60 THRU 79
                   DISPLAY SCORE " C"
               WHEN NOT 0 THRU 100
                   DISPLAY SCORE " INVALID"
               WHEN OTHER
                   DISPLAY SCORE " F"
           END-EVALUATE.
       LETTER-KIND.
           EVALUATE LETTER
               WHEN "A" WHEN "E" WHEN "I" WHEN "O" WHEN "U"
                   DISPLAY LETTER " VOWEL"
               WHEN "A" THRU "Z"
               WHEN "a" THRU "z"
                   DISPLAY LETTER " LETTER"
               WHEN ZERO THRU "9"
                   DISPLAY LETTER " DIGIT"
               WHEN OTHER
                   DISPLAY LETTER " SPECIAL"
           END-EVALUATE.
