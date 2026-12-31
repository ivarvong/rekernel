       IDENTIFICATION DIVISION.
       PROGRAM-ID. SORTFMT.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT LOGS   ASSIGN TO "logs.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
           SELECT RESULT ASSIGN TO "result.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
           SELECT SWORK  ASSIGN TO "fmt.srt".
       DATA DIVISION.
       FILE SECTION.
       FD  LOGS.
       01  LOG-REC.
           05  LOG-DD       PIC 99.
           05  FILLER       PIC X.
           05  LOG-MM       PIC 99.
           05  FILLER       PIC X.
           05  LOG-YY       PIC 9(4).
           05  FILLER       PIC X.
           05  LOG-TEXT     PIC X(10).
       FD  RESULT.
       01  RESULT-REC       PIC X(18).
       SD  SWORK.
       01  SWORK-REC.
           05  SW-DATE.
               10  SW-YY    PIC 9(4).
               10  SW-MM    PIC 99.
               10  SW-DD    PIC 99.
           05  SW-TEXT      PIC X(10).
       WORKING-STORAGE SECTION.
       01  LOG-EOF          PIC X VALUE "N".
       01  IN-CNT           PIC 9(3) VALUE 0.
       01  REL-CNT          PIC 9(3) VALUE 0.
       PROCEDURE DIVISION.
       0000-MAIN.
           SORT SWORK ASCENDING KEY SW-DATE SW-TEXT
               INPUT PROCEDURE 1000-SELECT THRU 1000-EXIT
               GIVING RESULT.
           DISPLAY "READ " IN-CNT " RELEASED " REL-CNT.
           STOP RUN.
       1000-SELECT.
           OPEN INPUT LOGS.
           PERFORM UNTIL LOG-EOF = "Y"
               READ LOGS
                   AT END MOVE "Y" TO LOG-EOF
                   NOT AT END
                       ADD 1 TO IN-CNT
                       IF LOG-MM > 0 AND LOG-MM < 13
                           MOVE LOG-YY TO SW-YY
                           MOVE LOG-MM TO SW-MM
                           MOVE LOG-DD TO SW-DD
                           MOVE LOG-TEXT TO SW-TEXT
                           RELEASE SWORK-REC
                           ADD 1 TO REL-CNT
                       ELSE
                           DISPLAY "BAD MONTH: " LOG-REC
                       END-IF
               END-READ
           END-PERFORM.
           CLOSE LOGS.
       1000-EXIT.
           EXIT.
