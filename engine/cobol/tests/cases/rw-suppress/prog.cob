       IDENTIFICATION DIVISION.
       PROGRAM-ID. RWSUPP.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT OUT-R ASSIGN "suppress.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  OUT-R REPORT SUP-R.
       WORKING-STORAGE SECTION.
       01  G           PIC 9.
       01  AMT         PIC 99.
       01  K           PIC 99.
       01  HOW-MANY    PIC 9 VALUE 0.
       REPORT SECTION.
       RD  SUP-R CONTROL IS G PAGE LIMIT 40 LINES.
       01  DET TYPE DE LINE PLUS 1.
           05  COL 1   PIC 9   SOURCE G.
           05  COL 4   PIC Z9  SOURCE AMT.
       01  FOOT-G TYPE CF G LINE PLUS 1.
           05  COL 1   PIC X(3) VALUE "SUM".
           05  G-TOT COL 6 PIC ZZ9 SUM AMT.
       PROCEDURE DIVISION.
       DECLARATIVES.
       FOOT-SECT SECTION.
           USE BEFORE REPORTING FOOT-G.
       FOOT-P.
           ADD 1 TO HOW-MANY.
           IF HOW-MANY = 2 SUPPRESS PRINTING.
       END DECLARATIVES.
       MAIN SECTION.
       M1.
           OPEN OUTPUT OUT-R.
           INITIATE SUP-R.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 6
               COMPUTE G = (K + 1) / 2
               COMPUTE AMT = K * 3
               GENERATE DET
           END-PERFORM.
           TERMINATE SUP-R.
           CLOSE OUT-R.
           DISPLAY "FOOTINGS " HOW-MANY.
           STOP RUN.
