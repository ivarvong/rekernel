       IDENTIFICATION DIVISION.
       PROGRAM-ID. RWCTL.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT SALES ASSIGN "sales.txt" LINE SEQUENTIAL.
           SELECT PRT   ASSIGN "control.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  SALES.
       01  SALE-REC.
           05  S-REGION     PIC X(6).
           05  S-ITEM       PIC X(8).
           05  S-AMOUNT     PIC 9(4)V99.
       FD  PRT REPORT IS SALES-REPORT.
       WORKING-STORAGE SECTION.
       01  EOF-SW           PIC X VALUE "N".
       REPORT SECTION.
       RD  SALES-REPORT
           CONTROLS ARE FINAL S-REGION
           PAGE LIMIT 40 LINES
           HEADING 1 FIRST DETAIL 3 LAST DETAIL 34 FOOTING 38.
       01  TYPE PH.
           02  LINE 1.
               03  COL 1    PIC X(6)  VALUE "REGION".
               03  COL 10   PIC X(4)  VALUE "ITEM".
               03  COL 22   PIC X(6)  VALUE "AMOUNT".
       01  SALE-LINE TYPE DE.
           02  LINE PLUS 1.
               03  COL 1    PIC X(6)      SOURCE S-REGION.
               03  COL 10   PIC X(8)      SOURCE S-ITEM.
               03  COL 19   PIC Z,ZZ9.99  SOURCE S-AMOUNT.
       01  TYPE CF S-REGION.
           02  LINE PLUS 1.
               03  COL 10   PIC X(6)      VALUE "TOTAL ".
               03  COL 16   PIC X(6)      SOURCE S-REGION.
               03  REG-SUM COL 25 PIC ZZ,ZZ9.99 SUM S-AMOUNT.
           02  LINE PLUS 1.
               03  COL 1    PIC X         VALUE SPACE.
       01  TYPE CF FINAL.
           02  LINE PLUS 1.
               03  COL 1    PIC X(11)     VALUE "GRAND TOTAL".
               03  COL 25   PIC ZZ,ZZ9.99 SUM REG-SUM.
       PROCEDURE DIVISION.
       BEGIN.
           OPEN INPUT SALES OUTPUT PRT.
           INITIATE SALES-REPORT.
           READ SALES AT END MOVE "Y" TO EOF-SW.
           PERFORM UNTIL EOF-SW = "Y"
               GENERATE SALE-LINE
               READ SALES AT END MOVE "Y" TO EOF-SW END-READ
           END-PERFORM.
           TERMINATE SALES-REPORT.
           CLOSE SALES PRT.
           DISPLAY "DONE".
           STOP RUN.
