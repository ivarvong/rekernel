       IDENTIFICATION DIVISION.
       PROGRAM-ID. CTLBRK.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT SALES-IN ASSIGN TO "sales.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
           SELECT SALES-RPT ASSIGN TO "sales.rpt"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  SALES-IN.
       01  SI.
           03 SI-REGION      PIC X(5).
           03 SI-REP         PIC X(6).
           03 SI-AMT         PIC S9(5)V99 SIGN LEADING SEPARATE.
       FD  SALES-RPT.
       01  RL                PIC X(50).
       WORKING-STORAGE SECTION.
       01  SW                PIC X VALUE SPACE.
       01  PREV-REGION       PIC X(5).
       01  PREV-REP          PIC X(6).
       01  TOTALS            COMP-3.
           03 REP-T          PIC S9(7)V99 VALUE 0.
           03 REG-T          PIC S9(7)V99 VALUE 0.
           03 ALL-T          PIC S9(7)V99 VALUE 0.
       01  D-LINE.
           03 D-REG          PIC X(7).
           03 D-REP          PIC X(8).
           03 D-AMT          PIC ZZ,ZZ9.99CR.
           03 D-STAR         PIC X(5).
       PROCEDURE DIVISION.
       MAIN-LOGIC SECTION.
       OPENING.
           OPEN INPUT SALES-IN OUTPUT SALES-RPT.
           PERFORM GET-SALE.
           MOVE SI-REGION TO PREV-REGION.
           MOVE SI-REP TO PREV-REP.
           PERFORM PROCESS-SALE UNTIL SW = "E".
           PERFORM REGION-BREAK.
           MOVE "TOTAL" TO D-REG.
           MOVE SPACES TO D-REP.
           MOVE ALL-T TO D-AMT.
           MOVE "***" TO D-STAR.
           WRITE RL FROM D-LINE.
           CLOSE SALES-IN SALES-RPT.
           DISPLAY "DONE " D-AMT.
           STOP RUN.
       PROCESS-SALE.
           IF SI-REGION NOT = PREV-REGION
               PERFORM REGION-BREAK
           ELSE
               IF SI-REP NOT = PREV-REP
                   PERFORM REP-BREAK.
           ADD SI-AMT TO REP-T.
           PERFORM GET-SALE.
       REP-BREAK.
           MOVE PREV-REGION TO D-REG.
           MOVE PREV-REP TO D-REP.
           MOVE REP-T TO D-AMT.
           MOVE SPACES TO D-STAR.
           WRITE RL FROM D-LINE.
           DISPLAY D-LINE.
           ADD REP-T TO REG-T.
           MOVE 0 TO REP-T.
           MOVE SI-REP TO PREV-REP.
       REGION-BREAK.
           PERFORM REP-BREAK.
           MOVE PREV-REGION TO D-REG.
           MOVE "ALL" TO D-REP.
           MOVE REG-T TO D-AMT.
           MOVE "*" TO D-STAR.
           WRITE RL FROM D-LINE.
           DISPLAY D-LINE.
           ADD REG-T TO ALL-T.
           MOVE 0 TO REG-T.
           MOVE SI-REGION TO PREV-REGION.
       GET-SALE.
           READ SALES-IN AT END MOVE "E" TO SW.
