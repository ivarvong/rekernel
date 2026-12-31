       IDENTIFICATION DIVISION.
       PROGRAM-ID. RWDET.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT RPT-FILE ASSIGN TO "detail.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  RPT-FILE REPORT IS PLAYERS.
       WORKING-STORAGE SECTION.
       01  PLAYER-DATA.
           05  FILLER      PIC X(13) VALUE "ANDERSON  012".
           05  FILLER      PIC X(13) VALUE "BRUNO     007".
           05  FILLER      PIC X(13) VALUE "CHEN      150".
       01  PT REDEFINES PLAYER-DATA.
           05  PL          OCCURS 3.
               10  PL-NAME PIC X(10).
               10  PL-GOAL PIC 9(3).
       01  I               PIC 9.
       REPORT SECTION.
       RD  PLAYERS
           PAGE LIMIT IS 20 LINES
           HEADING 1
           FIRST DETAIL 4
           LAST DETAIL 16
           FOOTING 18.
       01  TYPE IS PAGE HEADING.
           05  LINE 1.
               10  COLUMN 1     PIC X(12) VALUE "PLAYER LIST".
               10  COLUMN 20    PIC X(5)  VALUE "PAGE ".
               10  COLUMN 25    PIC Z9    SOURCE PAGE-COUNTER.
           05  LINE 2.
               10  COLUMN 1     PIC X(26) VALUE ALL "-".
       01  PLAYER-LINE TYPE IS DETAIL LINE PLUS 1.
           05  COLUMN 3         PIC X(10) SOURCE PL-NAME(I).
           05  COLUMN 20        PIC ZZ9   SOURCE PL-GOAL(I).
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT RPT-FILE.
           INITIATE PLAYERS.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 3
               GENERATE PLAYER-LINE
           END-PERFORM.
           TERMINATE PLAYERS.
           CLOSE RPT-FILE.
           DISPLAY "REPORT WRITTEN".
           STOP RUN.
