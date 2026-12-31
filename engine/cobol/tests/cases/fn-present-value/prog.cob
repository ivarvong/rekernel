       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNPV.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  FLOWS.
           05  FLOW     PIC S9(5)V99 COMP-3 OCCURS 4.
       01  R            PIC S9(7)V9(4).
       01  E            PIC -(7)9.9(4).
       01  K            PIC 9.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 4
               COMPUTE FLOW(K) = 500 * K
           END-PERFORM
           COMPUTE R ROUNDED =
               FUNCTION PRESENT-VALUE(0.1, 110)
           MOVE R TO E DISPLAY "ONE    " E
           COMPUTE R ROUNDED =
               FUNCTION PRESENT-VALUE(0.1, 100, 100, 100)
           MOVE R TO E DISPLAY "THREE  " E
           COMPUTE R ROUNDED =
               FUNCTION PRESENT-VALUE(0.08, 
               FLOW(1) FLOW(2) FLOW(3) FLOW(4))
           MOVE R TO E DISPLAY "TABLE  " E
           COMPUTE R ROUNDED =
               FUNCTION PRESENT-VALUE(0, 
               FLOW(1) FLOW(2) FLOW(3) FLOW(4))
           MOVE R TO E DISPLAY "RATE 0 " E
           COMPUTE R ROUNDED =
               FUNCTION PRESENT-VALUE(0.08, 
               FLOW(1) FLOW(2) FLOW(3) FLOW(4)) - 3500
           MOVE R TO E DISPLAY "NET    " E
           STOP RUN.
