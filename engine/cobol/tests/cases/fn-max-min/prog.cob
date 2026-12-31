       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNMAX.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  TB.
           05  T        PIC S9(3)V9 OCCURS 6 TIMES.
       01  NMS.
           05  NM       PIC X(5) OCCURS 3 TIMES.
       01  N            PIC S9(5)V99.
       01  E            PIC -(5)9.99.
       01  I            PIC 9.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 6
               COMPUTE T(I) = (I - 3) * (I - 4) * 2.5 - I
           END-PERFORM.
           MOVE "MANGOAPPLEZEBRA" TO NMS.
           COMPUTE N = FUNCTION MAX(3, 17, -4). PERFORM SHOW.
           COMPUTE N = FUNCTION MIN(3, 17, -4). PERFORM SHOW.
           COMPUTE N = FUNCTION MAX(
               T(1) T(2) T(3) T(4) T(5) T(6)). PERFORM SHOW.
           COMPUTE N = FUNCTION MIN(
               T(1) T(2) T(3) T(4) T(5) T(6)). PERFORM SHOW.
           COMPUTE N = FUNCTION MAX(
               T(1) T(2) T(3) T(4) T(5) T(6), 99.75). PERFORM SHOW.
           COMPUTE N = FUNCTION MIN(T(1) T(2) T(3)). PERFORM SHOW.
           COMPUTE N = FUNCTION MAX(1 + 1, 2 * 3, 10 / 4).
           PERFORM SHOW.
           DISPLAY FUNCTION MAX("PEAR", "PLUM", "FIG").
           DISPLAY FUNCTION MIN("PEAR", "PLUM", "FIG").
           DISPLAY FUNCTION MAX(NM(1) NM(2) NM(3)) " "
               FUNCTION MIN(NM(1) NM(2) NM(3)).
           STOP RUN.
       SHOW.
           MOVE N TO E.
           DISPLAY E.
