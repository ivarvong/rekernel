       IDENTIFICATION DIVISION.
       PROGRAM-ID. MAINVAL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  I1              PIC S9(9) COMP-5 VALUE 40.
       01  I2              PIC S9(9) COMP-5 VALUE -7.
       01  RES             PIC S9(9) COMP-5 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           CALL "DIFF" USING BY VALUE I1 BY VALUE I2 BY REFERENCE RES.
           DISPLAY "RES " RES.
           CALL "DIFF" USING BY VALUE I1 I1 BY REFERENCE RES.
           DISPLAY "RES " RES.
           DISPLAY "I1 " I1 " I2 " I2.
           STOP RUN.
       END PROGRAM MAINVAL.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. DIFF.
       DATA DIVISION.
       LINKAGE SECTION.
       01  P1              PIC S9(9) COMP-5.
       01  P2              PIC S9(9) COMP-5.
       01  P3              PIC S9(9) COMP-5.
       PROCEDURE DIVISION USING BY VALUE P1 BY VALUE P2
           BY REFERENCE P3.
       D-1.
           COMPUTE P3 = P1 - P2.
           MOVE 0 TO P1.
           GOBACK.
       END PROGRAM DIFF.
