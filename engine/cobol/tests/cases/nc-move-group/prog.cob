       IDENTIFICATION DIVISION.
       PROGRAM-ID. GRPMOVE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  CUSTOMER.
           05  CUST-NO        PIC 9(4)      VALUE 1007.
           05  CUST-NAME      PIC X(8)      VALUE "MILLER".
           05  CUST-BAL       PIC S9(5)V99  VALUE 250.75.
       01  PRINT-COPY.
           05  PC-1           PIC X(2).
           05  PC-2           PIC X(6).
           05  PC-3           PIC X(11).
       01  SHORT-GROUP.
           05  SG-1           PIC X(3).
           05  SG-2           PIC 9(3).
       01  LONG-GROUP.
           05  LG-1           PIC X(19).
           05  LG-2           PIC X(4).
       01  NUM-GROUP.
           05  NG-1           PIC 9(3)V99.
           05  NG-2           PIC 9(3).
       01  ELEM               PIC X(10).
       01  NELEM              PIC 9(8).
       PROCEDURE DIVISION.
           MOVE CUSTOMER TO PRINT-COPY.
           DISPLAY "PC-1 [" PC-1 "]".
           DISPLAY "PC-2 [" PC-2 "]".
           DISPLAY "PC-3 [" PC-3 "]".
           MOVE CUSTOMER TO SHORT-GROUP.
           DISPLAY "SHORT [" SHORT-GROUP "]".
           MOVE ALL "*" TO LONG-GROUP.
           MOVE CUSTOMER TO LONG-GROUP.
           DISPLAY "LONG  [" LONG-GROUP "]".
           MOVE "12345678" TO NUM-GROUP.
           DISPLAY "NG-1 " NG-1 " NG-2 " NG-2.
           MOVE NUM-GROUP TO ELEM.
           DISPLAY "ELEM [" ELEM "]".
           MOVE NUM-GROUP TO NELEM.
           DISPLAY "NELEM " NELEM.
           MOVE NG-2 TO SHORT-GROUP.
           DISPLAY "NUMBER TO GROUP [" SHORT-GROUP "]".
           MOVE SHORT-GROUP TO CUSTOMER.
           DISPLAY "BACK [" CUSTOMER "]".
           MOVE "990012XY" TO CUST-NAME.
           MOVE CUST-NAME TO NUM-GROUP.
           DISPLAY "GROUP [" NUM-GROUP "]".
           STOP RUN.
