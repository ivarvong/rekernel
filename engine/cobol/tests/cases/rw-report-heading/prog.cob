       IDENTIFICATION DIVISION.
       PROGRAM-ID. RWHF.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT OUT-R ASSIGN "headfoot.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  OUT-R REPORT IS RH-RPT.
       WORKING-STORAGE SECTION.
       01  CNT         PIC 99 VALUE 0.
       REPORT SECTION.
       RD  RH-RPT
           PAGE LIMIT 20 LINES HEADING 1 FIRST DETAIL 6
           LAST DETAIL 15 FOOTING 17.
       01  TYPE REPORT HEADING.
           05  LINE 1  COLUMN 5   PIC X(12) VALUE "ANNUAL LIST".
           05  LINE 2  COLUMN 5   PIC X(11) VALUE ALL "=".
       01  TYPE PAGE HEADING.
           05  LINE 4  COLUMN 1   PIC X(6)  VALUE "NUMBER".
       01  LN TYPE DETAIL.
           05  LINE PLUS 1.
               10  COLUMN 3       PIC Z9    SOURCE CNT.
               10  COLUMN 7       PIC X(5)  VALUE "ENTRY".
       01  TYPE REPORT FOOTING.
           05  LINE 18.
               10  COLUMN 1       PIC X(14) VALUE "END OF REPORT.".
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT OUT-R.
           INITIATE RH-RPT.
           PERFORM 4 TIMES
               ADD 1 TO CNT
               GENERATE LN
           END-PERFORM.
           TERMINATE RH-RPT.
           CLOSE OUT-R.
           DISPLAY "COUNT " CNT.
           STOP RUN.
