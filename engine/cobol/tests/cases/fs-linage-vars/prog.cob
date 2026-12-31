       IDENTIFICATION DIVISION.
       PROGRAM-ID. LINAGE2.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT LIST-OUT ASSIGN TO "list.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  LIST-OUT
           LINAGE IS BODY-LINES LINES
               WITH FOOTING AT FOOT-LINE
               LINES AT TOP TOP-LINES
               LINES AT BOTTOM BOT-LINES.
       01  LIST-REC           PIC X(20).
       WORKING-STORAGE SECTION.
       01  BODY-LINES         PIC 99 VALUE 6.
       01  FOOT-LINE          PIC 99 VALUE 5.
       01  TOP-LINES          PIC 99 VALUE 0.
       01  BOT-LINES          PIC 99 VALUE 1.
       01  PAGE-CT            PIC 9 VALUE 1.
       01  I                  PIC 99 VALUE 0.
       01  OUT-LINE.
           05  FILLER         PIC X(5) VALUE "ITEM ".
           05  OUT-I          PIC 99.
       PROCEDURE DIVISION.
       RUN-IT.
           OPEN OUTPUT LIST-OUT
           PERFORM HEADING-LINE
           PERFORM UNTIL I = 9
               ADD 1 TO I
               MOVE I TO OUT-I
               WRITE LIST-REC FROM OUT-LINE BEFORE ADVANCING 1 LINE
                   AT EOP
                       DISPLAY "PAGE " PAGE-CT " FULL AFTER ITEM " I
                       ADD 1 TO PAGE-CT
                       WRITE LIST-REC FROM "-- MORE --"
                           BEFORE ADVANCING PAGE
                       PERFORM HEADING-LINE
               END-WRITE
           END-PERFORM
           CLOSE LIST-OUT
           DISPLAY "PAGES " PAGE-CT
           STOP RUN.
       HEADING-LINE.
           MOVE SPACES TO LIST-REC
           STRING "PAGE " PAGE-CT DELIMITED BY SIZE INTO LIST-REC
           WRITE LIST-REC BEFORE ADVANCING 2 LINES.
