       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNSTA2.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  A       PIC S9(3) VALUE 10.
       01  B       PIC S9(3) VALUE -4.
       01  C1      PIC S9(3)V99 COMP-3 VALUE 7.25.
       01  R       PIC S9(7)V999.
       01  E       PIC -(7)9.999.
       PROCEDURE DIVISION.
       MAIN.
           COMPUTE R = FUNCTION SUM(A, B, C1).
           MOVE R TO E. DISPLAY "SUM 3      " E.
           COMPUTE R = FUNCTION SUM(A).
           MOVE R TO E. DISPLAY "SUM 1      " E.
           COMPUTE R ROUNDED = FUNCTION MEAN(A, B, C1).
           MOVE R TO E. DISPLAY "MEAN 3     " E.
           COMPUTE R = FUNCTION MEDIAN(9, 1, 5).
           MOVE R TO E. DISPLAY "MEDIAN ODD " E.
           COMPUTE R = FUNCTION MEDIAN(9, 1, 5, 6).
           MOVE R TO E. DISPLAY "MEDIAN EVEN" E.
           COMPUTE R = FUNCTION MIDRANGE(A * 2, B, 0).
           MOVE R TO E. DISPLAY "MIDRANGE   " E.
           COMPUTE R = FUNCTION RANGE(A, B).
           MOVE R TO E. DISPLAY "RANGE      " E.
           COMPUTE R = FUNCTION VARIANCE(2, 4).
           MOVE R TO E. DISPLAY "VARIANCE   " E.
           COMPUTE R = FUNCTION SUM(A, B) / FUNCTION SUM(1, 1, 1).
           MOVE R TO E. DISPLAY "QUOTIENT   " E.
           STOP RUN.
