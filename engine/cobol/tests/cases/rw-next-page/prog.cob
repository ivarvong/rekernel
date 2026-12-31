       IDENTIFICATION DIVISION.
       PROGRAM-ID. RWNEXT.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT CLS ASSIGN "class.txt" LINE SEQUENTIAL.
           SELECT OUT-R ASSIGN "nextpage.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  CLS.
       01  CLS-REC.
           05  C-ROOM   PIC X(2).
           05  C-PUPIL  PIC X(6).
           05  C-MARK   PIC 99.
       FD  OUT-R REPORT CLASS-R.
       WORKING-STORAGE SECTION.
       01  DONE         PIC 9 VALUE 0.
       REPORT SECTION.
       RD  CLASS-R CONTROL IS C-ROOM
           PAGE LIMIT 15 LINES HEADING 1 FIRST DETAIL 3
           LAST DETAIL 10 FOOTING 13.
       01  TYPE PH.
           05  LINE 1.
               10  COL 1  PIC X(5) VALUE "ROOM ".
               10  COL 6  PIC X(2) SOURCE C-ROOM.
               10  COL 12 PIC X(2) VALUE "P.".
               10  COL 14 PIC 9    SOURCE PAGE-COUNTER.
       01  PUPIL TYPE DE LINE PLUS 1.
           05  COL 2      PIC X(6) SOURCE C-PUPIL.
           05  COL 10     PIC Z9   SOURCE C-MARK.
       01  TYPE CF C-ROOM LINE PLUS 1 NEXT GROUP NEXT PAGE.
           05  COL 2      PIC X(5) VALUE "MARKS".
           05  COL 9      PIC ZZ9  SUM C-MARK.
       PROCEDURE DIVISION.
       MAIN.
           OPEN INPUT CLS OUTPUT OUT-R.
           INITIATE CLASS-R.
           READ CLS AT END MOVE 1 TO DONE.
           PERFORM UNTIL DONE = 1
               GENERATE PUPIL
               READ CLS AT END MOVE 1 TO DONE END-READ
           END-PERFORM.
           TERMINATE CLASS-R.
           CLOSE CLS OUT-R.
           DISPLAY "GRADED".
           STOP RUN.
