       IDENTIFICATION DIVISION.
       PROGRAM-ID. ACNUM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  COUNT-IN      PIC 9(3).
       01  RAW           PIC X(12).
       01  AMT           PIC S9(5)V99.
       01  SHOW-AMT      PIC -(5)9.99.
       01  TOTAL         PIC S9(7)V99 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           ACCEPT COUNT-IN.
           DISPLAY "COUNT " COUNT-IN.
           PERFORM COUNT-IN TIMES
               ACCEPT RAW
               COMPUTE AMT = FUNCTION NUMVAL(RAW)
               ADD AMT TO TOTAL
               MOVE AMT TO SHOW-AMT
               DISPLAY RAW "=" SHOW-AMT
           END-PERFORM.
           MOVE TOTAL TO SHOW-AMT.
           DISPLAY "TOTAL       =" SHOW-AMT.
           STOP RUN.
