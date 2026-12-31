       IDENTIFICATION DIVISION.
       PROGRAM-ID. SALRANK.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT STAFF-FILE ASSIGN TO "STAFF.TXT"
               ORGANIZATION IS LINE SEQUENTIAL.
           SELECT SORT-FILE ASSIGN TO "STAFF.SRT".
       DATA DIVISION.
       FILE SECTION.
       FD  STAFF-FILE.
       01  STAFF-REC.
           05  ST-DEPT             PIC X(4).
           05  ST-NAME             PIC X(10).
           05  ST-BASE             PIC 9(5).
           05  ST-BONUS            PIC 9(4).
           05  ST-FLAG             PIC X.
               88  ST-RETIRED      VALUE "R".
       SD  SORT-FILE.
       01  SORT-REC.
           05  SO-DEPT             PIC X(4).
           05  SO-TOTAL            PIC 9(6) COMP-3.
           05  SO-NAME             PIC X(10).
           05  SO-INPUT-NO         PIC 9(3).
       WORKING-STORAGE SECTION.
       01  SWITCHES.
           05  INPUT-SW            PIC X VALUE LOW-VALUE.
               88  INPUT-ENDED     VALUE HIGH-VALUE.
           05  SORT-SW             PIC X VALUE LOW-VALUE.
               88  SORT-ENDED      VALUE HIGH-VALUE.
       01  COUNTERS COMP.
           05  READ-COUNT          PIC S9(4) VALUE ZERO.
           05  RELEASED            PIC S9(4) VALUE ZERO.
           05  RANK-NO             PIC S9(4).
           05  IN-DEPT             PIC S9(4).
       01  PREVIOUS-DEPT           PIC X(4) VALUE HIGH-VALUES.
       01  PREVIOUS-TOTAL          PIC 9(6).
       01  TOP-TOTAL               PIC 9(6).
       01  LINE-1.
           05  L-RANK              PIC Z9.
           05  FILLER              PIC X VALUE SPACE.
           05  L-NAME              PIC X(10).
           05  L-TOTAL             PIC ZZZ,ZZ9.
           05  L-OF-TOP            PIC ZZZ9.9.
           05  FILLER              PIC X VALUE "%".
           05  L-NO                PIC Z(4).
       01  PERCENT-WORK            PIC 9(3)V9.
       PROCEDURE DIVISION.
       CONTROL-SECTION SECTION.
       C-1.
           SORT SORT-FILE
               ASCENDING KEY SO-DEPT
               DESCENDING KEY SO-TOTAL
               ASCENDING KEY SO-NAME
               INPUT PROCEDURE SELECT-STAFF
               OUTPUT PROCEDURE PRINT-RANKING THRU PRINT-EXIT.
           DISPLAY "READ " READ-COUNT " RELEASED " RELEASED.
           DISPLAY "SORT-RETURN " SORT-RETURN.
           STOP RUN.
       SELECT-STAFF SECTION.
       SS-1.
           OPEN INPUT STAFF-FILE.
           PERFORM UNTIL INPUT-ENDED
               READ STAFF-FILE
                   AT END SET INPUT-ENDED TO TRUE
                   NOT AT END
                       ADD 1 TO READ-COUNT
                       IF NOT ST-RETIRED
                           MOVE ST-DEPT TO SO-DEPT
                           ADD ST-BASE ST-BONUS GIVING SO-TOTAL
                           MOVE ST-NAME TO SO-NAME
                           MOVE READ-COUNT TO SO-INPUT-NO
                           RELEASE SORT-REC
                           ADD 1 TO RELEASED
                       END-IF
               END-READ
           END-PERFORM.
           CLOSE STAFF-FILE.
       PRINT-RANKING SECTION.
       PR-1.
           RETURN SORT-FILE AT END GO TO PRINT-EXIT.
           IF SO-DEPT NOT = PREVIOUS-DEPT
               DISPLAY "DEPARTMENT " SO-DEPT
               MOVE SO-DEPT TO PREVIOUS-DEPT
               MOVE SO-TOTAL TO TOP-TOTAL PREVIOUS-TOTAL
               MOVE 1 TO RANK-NO IN-DEPT
           ELSE
               ADD 1 TO IN-DEPT
               IF SO-TOTAL NOT = PREVIOUS-TOTAL
                   MOVE IN-DEPT TO RANK-NO
                   MOVE SO-TOTAL TO PREVIOUS-TOTAL.
           MOVE RANK-NO TO L-RANK.
           MOVE SO-NAME TO L-NAME.
           MOVE SO-TOTAL TO L-TOTAL.
           COMPUTE PERCENT-WORK ROUNDED = SO-TOTAL * 100 / TOP-TOTAL.
           MOVE PERCENT-WORK TO L-OF-TOP.
           MOVE SO-INPUT-NO TO L-NO.
           DISPLAY LINE-1.
           GO TO PR-1.
       PRINT-EXIT.
           EXIT.
