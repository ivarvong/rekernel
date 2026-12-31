       IDENTIFICATION DIVISION.
       PROGRAM-ID. CAESAR.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  ALPHABETS.
           05  UPPER-26            PIC X(26)
               VALUE "ABCDEFGHIJKLMNOPQRSTUVWXYZ".
           05  LOWER-26            PIC X(26)
               VALUE "abcdefghijklmnopqrstuvwxyz".
       01  DOUBLED.
           05  DOUBLE-UP           PIC X(52).
           05  DOUBLE-LOW          PIC X(52).
       01  SHIFTED-UP              PIC X(26).
       01  SHIFTED-LOW             PIC X(26).
       01  MESSAGE-1               PIC X(50) VALUE
           "The Quick Brown Fox Jumps Over 13 Lazy Dogs!".
       01  MESSAGE-2               PIC X(100) VALUE
       "Wkh whohskrqh qhyhu vwrsshg ulqjlqj, vr hyhubrqh lq wkh vhfwlrq
      -    " zhqw krph hduob".
       01  WORK-TEXT               PIC X(100).
       01  SHIFT-BY                PIC S99.
       01  FREQUENCIES.
           05  FREQ                PIC 999 OCCURS 26.
       01  L                       PIC 99.
       01  BIGGEST                 PIC 99.
       01  GUESS                   PIC S99.
       01  STARS-OUT                     PIC X(20).
       PROCEDURE DIVISION.
       MAIN-PARA.
           STRING UPPER-26 UPPER-26 DELIMITED BY SIZE INTO DOUBLE-UP.
           STRING LOWER-26 LOWER-26 DELIMITED BY SIZE INTO DOUBLE-LOW.
           MOVE 3 TO SHIFT-BY.
           MOVE MESSAGE-1 TO WORK-TEXT.
           PERFORM ENCODE-TEXT.
           DISPLAY SHIFT-BY " " WORK-TEXT (1:50).
           COMPUTE SHIFT-BY = 26 - SHIFT-BY.
           PERFORM ENCODE-TEXT.
           DISPLAY SHIFT-BY " " WORK-TEXT (1:50).
           MOVE 13 TO SHIFT-BY.
           PERFORM ENCODE-TEXT.
           DISPLAY SHIFT-BY " " WORK-TEXT (1:50).
           PERFORM ENCODE-TEXT.
           DISPLAY SHIFT-BY " " WORK-TEXT (1:50).
           IF WORK-TEXT = MESSAGE-1 DISPLAY "ROT13 TWICE IS THE SAME".
           MOVE MESSAGE-2 TO WORK-TEXT.
           PERFORM COUNT-LETTERS.
           PERFORM SHOW-FREQUENCIES.
           PERFORM GUESS-SHIFT.
           DISPLAY "GUESSED SHIFT " GUESS.
           COMPUTE SHIFT-BY = FUNCTION MOD (26 - GUESS, 26).
           PERFORM ENCODE-TEXT.
           DISPLAY WORK-TEXT.
           STOP RUN.
       ENCODE-TEXT.
           MOVE DOUBLE-UP (SHIFT-BY + 1:26) TO SHIFTED-UP.
           MOVE DOUBLE-LOW (SHIFT-BY + 1:26) TO SHIFTED-LOW.
           INSPECT WORK-TEXT CONVERTING UPPER-26 TO SHIFTED-UP.
           INSPECT WORK-TEXT CONVERTING LOWER-26 TO SHIFTED-LOW.
       COUNT-LETTERS.
           INITIALIZE FREQUENCIES.
           PERFORM VARYING L FROM 1 BY 1 UNTIL L > 26
               INSPECT WORK-TEXT TALLYING FREQ (L)
                   FOR ALL UPPER-26 (L:1) ALL LOWER-26 (L:1)
           END-PERFORM.
       SHOW-FREQUENCIES.
           PERFORM VARYING L FROM 1 BY 1 UNTIL L > 26
               IF FREQ (L) > 3
                   MOVE SPACES TO STARS-OUT
                   MOVE ALL "*" TO STARS-OUT (1:FREQ (L))
                   DISPLAY UPPER-26 (L:1) " " FREQ (L) " " STARS-OUT
               END-IF
           END-PERFORM.
       GUESS-SHIFT.
           MOVE 1 TO BIGGEST.
           PERFORM VARYING L FROM 2 BY 1 UNTIL L > 26
               IF FREQ (L) > FREQ (BIGGEST) MOVE L TO BIGGEST END-IF
           END-PERFORM.
      *   the most frequent letter stands for E, the fifth
           COMPUTE GUESS = BIGGEST - 5.
           IF GUESS < 0 ADD 26 TO GUESS.
