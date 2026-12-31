       IDENTIFICATION DIVISION.
       PROGRAM-ID. RWPAGE.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT OUT-R ASSIGN "paging.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  OUT-R REPORT SQUARES.
       WORKING-STORAGE SECTION.
       01  N           PIC 99.
       01  N2          PIC 9(4).
       REPORT SECTION.
       RD  SQUARES
           PAGE LIMIT IS 12 LINES
           HEADING 1
           FIRST DETAIL 3
           LAST DETAIL 8
           FOOTING 10.
       01  TYPE PAGE HEADING.
           05  LINE 1.
               10  COLUMN 1  PIC X(7)  VALUE "SQUARES".
               10  COLUMN 12 PIC X(5)  VALUE "PAGE ".
               10  COLUMN 17 PIC 9     SOURCE PAGE-COUNTER.
       01  SQ-LINE TYPE DETAIL.
           05  LINE PLUS 1.
               10  COLUMN 2  PIC Z9    SOURCE N.
               10  COLUMN 8  PIC Z,ZZ9 SOURCE N2.
       01  TYPE PAGE FOOTING.
           05  LINE 11.
               10  COLUMN 1  PIC X(16) VALUE "------ END PAGE ".
               10  COLUMN 17 PIC 9     SOURCE PAGE-COUNTER.
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT OUT-R.
           INITIATE SQUARES.
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 14
               COMPUTE N2 = N * N
               GENERATE SQ-LINE
           END-PERFORM.
           TERMINATE SQUARES.
           CLOSE OUT-R.
           DISPLAY "PAGES DONE".
           STOP RUN.
