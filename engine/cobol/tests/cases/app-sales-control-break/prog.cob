       IDENTIFICATION DIVISION.
       PROGRAM-ID. SALESRPT.
      *****************************************************************
      *  THREE LEVEL CONTROL BREAK. INPUT IS SORTED BY REGION,        *
      *  SALESMAN, PRODUCT.                                           *
      *****************************************************************
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT SALES-FILE   ASSIGN TO "SALES.DAT"
                  ORGANIZATION IS LINE SEQUENTIAL.
           SELECT REPORT-FILE  ASSIGN TO "SALES.RPT"
                  ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  SALES-FILE.
       01  SALES-REC.
           05  SR-KEYS.
               10  SR-REGION       PIC X(5).
               10  SR-SALESMAN     PIC X(8).
               10  SR-PRODUCT      PIC X(6).
           05  SR-UNITS            PIC 9(3).
           05  SR-AMOUNT           PIC 9(5)V99.
       FD  REPORT-FILE.
       01  REPORT-REC              PIC X(60).
       WORKING-STORAGE SECTION.
       01  FLAGS.
           05  MORE-RECORDS        PIC X  VALUE "Y".
       01  HOLD-KEYS.
           05  HOLD-REGION         PIC X(5).
           05  HOLD-SALESMAN       PIC X(8).
           05  HOLD-PRODUCT        PIC X(6).
       01  ACCUMULATORS.
           05  ACCUM-LEVEL         OCCURS 4 TIMES INDEXED BY LV.
               10  ACC-UNITS       PIC 9(5)     COMP-3.
               10  ACC-AMOUNT      PIC 9(7)V99  COMP-3.
       01  PRINT-AREA.
           05  PA-REGION           PIC X(7).
           05  PA-SALESMAN         PIC X(10).
           05  PA-PRODUCT          PIC X(8).
           05  PA-UNITS            PIC ZZ,ZZ9.
           05  PA-AMOUNT           PIC ZZ,ZZZ,ZZ9.99.
           05  PA-STARS            PIC X(4).
       PROCEDURE DIVISION.
       A000-CONTROL.
           PERFORM A100-INITIALIZE.
           PERFORM B100-PROCESS-RECORD UNTIL MORE-RECORDS = "N".
           PERFORM C300-REGION-BREAK.
           MOVE SPACES TO PRINT-AREA.
           MOVE "GRAND TOTAL" TO PRINT-AREA.
           SET LV TO 4.
           PERFORM D100-PRINT-LEVEL.
           CLOSE SALES-FILE REPORT-FILE.
           STOP RUN.
       A100-INITIALIZE.
           OPEN INPUT  SALES-FILE.
           OPEN OUTPUT REPORT-FILE.
           PERFORM VARYING LV FROM 1 BY 1 UNTIL LV > 4
               MOVE ZERO TO ACC-UNITS (LV) ACC-AMOUNT (LV)
           END-PERFORM.
           MOVE SPACES TO REPORT-REC.
           MOVE "REGION SALESMAN  PRODUCT  UNITS       AMOUNT" TO
               REPORT-REC.
           DISPLAY REPORT-REC.
           WRITE REPORT-REC.
           PERFORM B900-READ.
           MOVE SR-KEYS TO HOLD-KEYS.
       B100-PROCESS-RECORD.
           EVALUATE TRUE
               WHEN SR-REGION NOT = HOLD-REGION
                   PERFORM C300-REGION-BREAK
               WHEN SR-SALESMAN NOT = HOLD-SALESMAN
                   PERFORM C200-SALESMAN-BREAK
               WHEN SR-PRODUCT NOT = HOLD-PRODUCT
                   PERFORM C100-PRODUCT-BREAK
           END-EVALUATE.
           ADD SR-UNITS TO ACC-UNITS (1).
           ADD SR-AMOUNT TO ACC-AMOUNT (1).
           PERFORM B900-READ.
       B900-READ.
           READ SALES-FILE
               AT END MOVE "N" TO MORE-RECORDS.
       C100-PRODUCT-BREAK.
           MOVE SPACES TO PRINT-AREA.
           MOVE HOLD-REGION TO PA-REGION.
           MOVE HOLD-SALESMAN TO PA-SALESMAN.
           MOVE HOLD-PRODUCT TO PA-PRODUCT.
           SET LV TO 1.
           PERFORM D100-PRINT-LEVEL.
           MOVE SR-PRODUCT TO HOLD-PRODUCT.
       C200-SALESMAN-BREAK.
           PERFORM C100-PRODUCT-BREAK.
           MOVE SPACES TO PRINT-AREA.
           MOVE HOLD-REGION TO PA-REGION.
           MOVE HOLD-SALESMAN TO PA-SALESMAN.
           MOVE "TOTAL" TO PA-PRODUCT.
           MOVE "*" TO PA-STARS.
           SET LV TO 2.
           PERFORM D100-PRINT-LEVEL.
           MOVE SR-SALESMAN TO HOLD-SALESMAN.
       C300-REGION-BREAK.
           PERFORM C200-SALESMAN-BREAK.
           MOVE SPACES TO PRINT-AREA.
           MOVE HOLD-REGION TO PA-REGION.
           MOVE "TOTAL" TO PA-SALESMAN.
           MOVE "**" TO PA-STARS.
           SET LV TO 3.
           PERFORM D100-PRINT-LEVEL.
           MOVE SR-REGION TO HOLD-REGION.
       D100-PRINT-LEVEL.
           MOVE ACC-UNITS (LV) TO PA-UNITS.
           MOVE ACC-AMOUNT (LV) TO PA-AMOUNT.
           MOVE PRINT-AREA TO REPORT-REC.
           DISPLAY REPORT-REC.
           WRITE REPORT-REC.
           IF LV < 4
               ADD ACC-UNITS (LV) TO ACC-UNITS (LV + 1)
               ADD ACC-AMOUNT (LV) TO ACC-AMOUNT (LV + 1)
               MOVE ZERO TO ACC-UNITS (LV) ACC-AMOUNT (LV).
