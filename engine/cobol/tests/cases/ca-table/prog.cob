       IDENTIFICATION DIVISION.
       PROGRAM-ID. TABMAIN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  T-SIZE          PIC 99 COMP.
       01  T.
           05  CELL        PIC S9(3) OCCURS 10 TIMES.
       01  RES.
           05  R-SUM       PIC S9(5).
           05  R-MIN       PIC S9(3).
           05  R-MAX       PIC S9(3).
           05  R-AVG       PIC -(4)9.99.
       01  K               PIC 99.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 10
               COMPUTE CELL(K) = K * K - 20
           END-PERFORM.
           MOVE 10 TO T-SIZE.
           CALL "STATS" USING T-SIZE T RES.
           PERFORM SHOW.
           MOVE 4 TO T-SIZE.
           CALL "STATS" USING T-SIZE T RES.
           PERFORM SHOW.
           CALL "STATS" USING T-SIZE CELL(7) RES.
           PERFORM SHOW.
           STOP RUN.
       SHOW.
           DISPLAY "N " T-SIZE " SUM " R-SUM " MIN " R-MIN
               " MAX " R-MAX " AVG " R-AVG.
       END PROGRAM TABMAIN.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. STATS.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  I               PIC 99 COMP.
       LINKAGE SECTION.
       01  L-N             PIC 99 COMP.
       01  L-T.
           05  L-C         PIC S9(3) OCCURS 1 TO 99 TIMES
                           DEPENDING ON L-N.
       01  L-R.
           05  L-SUM       PIC S9(5).
           05  L-MIN       PIC S9(3).
           05  L-MAX       PIC S9(3).
           05  L-AVG       PIC -(4)9.99.
       PROCEDURE DIVISION USING L-N L-T L-R.
       MAIN.
           MOVE 0 TO L-SUM.
           MOVE L-C(1) TO L-MIN L-MAX.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > L-N
               ADD L-C(I) TO L-SUM
               IF L-C(I) < L-MIN MOVE L-C(I) TO L-MIN END-IF
               IF L-C(I) > L-MAX MOVE L-C(I) TO L-MAX END-IF
           END-PERFORM.
           COMPUTE L-AVG ROUNDED = L-SUM / L-N.
       END PROGRAM STATS.
