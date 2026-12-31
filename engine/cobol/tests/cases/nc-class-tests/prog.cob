       IDENTIFICATION DIVISION.
       PROGRAM-ID. CLASSES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SAMPLES.
           05  FILLER    PIC X(5) VALUE "12345".
           05  FILLER    PIC X(5) VALUE "1234 ".
           05  FILLER    PIC X(5) VALUE " 1234".
           05  FILLER    PIC X(5) VALUE "-1234".
           05  FILLER    PIC X(5) VALUE "ABCDE".
           05  FILLER    PIC X(5) VALUE "abcde".
           05  FILLER    PIC X(5) VALUE "Ab De".
           05  FILLER    PIC X(5) VALUE "AB1DE".
           05  FILLER    PIC X(5) VALUE SPACES.
           05  FILLER    PIC X(5) VALUE "1.234".
       01  FILLER REDEFINES SAMPLES.
           05  SAMPLE    PIC X(5) OCCURS 10 TIMES.
       01  S             PIC 99.
       01  ANSWER.
           05  A-NUM     PIC X(4).
           05  A-ALPHA   PIC X(6).
           05  A-LOWER   PIC X(6).
           05  A-UPPER   PIC X(6).
           05  A-NOTNUM  PIC X(4).
       PROCEDURE DIVISION.
       LOOK.
           PERFORM LOOK-1 VARYING S FROM 1 BY 1 UNTIL S > 10.
           STOP RUN.
       LOOK-1.
           MOVE SPACES TO ANSWER.
           IF SAMPLE(S) IS NUMERIC MOVE "NUM" TO A-NUM.
           IF SAMPLE(S) IS ALPHABETIC MOVE "ALPHA" TO A-ALPHA.
           IF SAMPLE(S) IS ALPHABETIC-LOWER MOVE "LOWER" TO A-LOWER.
           IF SAMPLE(S) IS ALPHABETIC-UPPER MOVE "UPPER" TO A-UPPER.
           IF SAMPLE(S) IS NOT NUMERIC MOVE "NOT#" TO A-NOTNUM.
           DISPLAY "[" SAMPLE(S) "] " ANSWER.
