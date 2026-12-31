       IDENTIFICATION DIVISION.
       PROGRAM-ID. OLDSTYLE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       77  I         PIC 99 VALUE ZERO.
       77  J         PIC 99 VALUE ZERO.
       77  ACC       PIC 9(5) VALUE ZERO.
       77  MODE-SW   PIC 9 VALUE 1.
       PROCEDURE DIVISION.
       010-OUTER.
           ADD 1 TO I.
           IF I > 4 GO TO 040-DONE.
           MOVE I TO J.
       020-INNER.
           IF J = 0 GO TO 030-NEXT.
           COMPUTE ACC = ACC + I * J.
           SUBTRACT 1 FROM J.
           GO TO 020-INNER.
       030-NEXT.
           DISPLAY "I " I " ACC " ACC.
           GO TO 010-OUTER.
       040-DONE.
           GO TO 050-ONE 060-TWO 070-THREE DEPENDING ON MODE-SW.
           DISPLAY "MODE OUT OF RANGE " MODE-SW.
           GO TO 999-STOP.
       050-ONE.
           DISPLAY "MODE ONE".
           MOVE 3 TO MODE-SW.
           GO TO 040-DONE.
       060-TWO.
           DISPLAY "MODE TWO".
           MOVE 9 TO MODE-SW.
           GO TO 040-DONE.
       070-THREE.
           DISPLAY "MODE THREE".
           MOVE 2 TO MODE-SW.
           GO TO 040-DONE.
       999-STOP.
           DISPLAY "STOP".
           STOP RUN.
