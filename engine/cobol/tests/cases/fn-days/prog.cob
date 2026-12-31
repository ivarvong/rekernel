       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNDAY.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  JUL        PIC 9(7).
       01  GREG       PIC 9(8).
       01  G-R REDEFINES GREG.
           05  GY     PIC 9(4).
           05  GM     PIC 99.
           05  GD     PIC 99.
       01  N          PIC 9(7).
       PROCEDURE DIVISION.
       MAIN.
           COMPUTE N = FUNCTION INTEGER-OF-DAY(1601001).
           DISPLAY "FIRST DAY " N.
           COMPUTE N = FUNCTION INTEGER-OF-DAY(2024366).
           DISPLAY "2024366   " N.
           COMPUTE JUL = FUNCTION DAY-OF-INTEGER(N + 1).
           DISPLAY "NEXT DAY  " JUL.
           MOVE 20240301 TO GREG.
           PERFORM TO-JUL.
           MOVE 20230301 TO GREG.
           PERFORM TO-JUL.
           MOVE 20001231 TO GREG.
           PERFORM TO-JUL.
           MOVE 19001231 TO GREG.
           PERFORM TO-JUL.
           MOVE 1999060 TO JUL.
           COMPUTE GREG = FUNCTION DATE-OF-INTEGER(
               FUNCTION INTEGER-OF-DAY(JUL)).
           DISPLAY "1999060 IS " GY "/" GM "/" GD.
           MOVE 2000060 TO JUL.
           COMPUTE GREG = FUNCTION DATE-OF-INTEGER(
               FUNCTION INTEGER-OF-DAY(JUL)).
           DISPLAY "2000060 IS " GY "/" GM "/" GD.
           STOP RUN.
       TO-JUL.
           COMPUTE JUL = FUNCTION DAY-OF-INTEGER(
               FUNCTION INTEGER-OF-DATE(GREG)).
           DISPLAY GREG " IS " JUL.
