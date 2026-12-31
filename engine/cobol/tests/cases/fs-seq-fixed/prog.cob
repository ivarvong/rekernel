       IDENTIFICATION DIVISION.
       PROGRAM-ID. SEQFIX.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT STOCK-FILE ASSIGN TO "stock.dat"
               ORGANIZATION IS SEQUENTIAL
               ACCESS MODE IS SEQUENTIAL
               FILE STATUS IS FS.
       DATA DIVISION.
       FILE SECTION.
       FD  STOCK-FILE
           LABEL RECORDS ARE STANDARD
           BLOCK CONTAINS 0 RECORDS
           RECORD CONTAINS 21 CHARACTERS
           DATA RECORD IS STOCK-REC.
       01  STOCK-REC.
           05  SKU         PIC X(6).
           05  QTY         PIC S9(5) COMP-3.
           05  PRICE       PIC S9(5)V99.
           05  BIN-NO      PIC S9(4) COMP.
           05  FILLER      PIC X(3).
       WORKING-STORAGE SECTION.
       01  FS              PIC XX.
       01  I               PIC 99.
       01  TOTAL-VAL       PIC S9(9)V99 VALUE ZERO.
       01  ED              PIC -(7)9.99.
       01  EQ              PIC -(5)9.
       PROCEDURE DIVISION.
       FIRST-PARA.
           OPEN OUTPUT STOCK-FILE.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 5
               INITIALIZE STOCK-REC
               MOVE SPACES TO STOCK-REC
               STRING "SK" I "-A" DELIMITED BY SIZE INTO SKU
               COMPUTE QTY = 100 * I - 250
               COMPUTE PRICE = I * 1.25
               COMPUTE BIN-NO = -7 * I
               WRITE STOCK-REC
           END-PERFORM.
           CLOSE STOCK-FILE.
           OPEN INPUT STOCK-FILE.
           READ STOCK-FILE.
           PERFORM UNTIL FS NOT = "00"
               MOVE QTY TO EQ
               MOVE PRICE TO ED
               DISPLAY SKU " QTY" EQ " PRICE" ED " BIN " BIN-NO
               COMPUTE TOTAL-VAL = TOTAL-VAL + QTY * PRICE
               READ STOCK-FILE
           END-PERFORM.
           DISPLAY "STOPPED WITH " FS.
           CLOSE STOCK-FILE.
           MOVE TOTAL-VAL TO ED.
           DISPLAY "VALUE " ED.
           STOP RUN.
