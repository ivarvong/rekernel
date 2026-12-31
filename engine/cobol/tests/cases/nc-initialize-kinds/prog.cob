       IDENTIFICATION DIVISION.
       PROGRAM-ID. MOVEDFLT.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  D-GROUP.
           05  D-X     PIC X(4).
           05  D-A     PIC A(2).
           05  D-9     PIC 9(3).
           05  D-S     PIC S9(3).
           05  D-P     PIC S9(3) COMP-3.
           05  D-B     PIC S9(4) COMP.
           05  D-Z     PIC ZZ9.
           05  D-T     PIC 9(2) OCCURS 3 TIMES.
       01  D-ALONE     PIC X(3).
       77  D-COUNT     PIC 9(5).
       PROCEDURE DIVISION.
       MAIN.
           INITIALIZE D-GROUP D-ALONE D-COUNT.
           DISPLAY "[" D-X "][" D-A "][" D-9 "][" D-S "][" D-P "][" D-B
               "]".
           DISPLAY "[" D-Z "][" D-T(1) D-T(2) D-T(3) "][" D-ALONE "]["
               D-COUNT "]".
           ADD 1 TO D-9 D-S D-P D-B D-T(2) D-COUNT.
           DISPLAY "[" D-9 "][" D-S "][" D-P "][" D-B "][" D-T(2) "]["
               D-COUNT "]".
           STOP RUN.
