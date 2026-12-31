       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNTRIM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  FIRST-N     PIC X(12) VALUE "Grace".
       01  LAST-N      PIC X(12) VALUE "Hopper".
       01  PADDED      PIC X(12) VALUE "   mid  le ".
       01  FULL-N      PIC X(26).
       01  P           PIC 99 VALUE 1.
       PROCEDURE DIVISION.
       MAIN.
           DISPLAY "[" FUNCTION TRIM(PADDED) "]".
           DISPLAY "[" FUNCTION TRIM(PADDED LEADING) "]".
           DISPLAY "[" FUNCTION TRIM(PADDED TRAILING) "]".
           DISPLAY FUNCTION TRIM(LAST-N) ", "
               FUNCTION TRIM(FIRST-N) ".".
           MOVE SPACES TO FULL-N.
           STRING FUNCTION TRIM(FIRST-N) " " FUNCTION TRIM(LAST-N)
               DELIMITED BY SIZE INTO FULL-N WITH POINTER P.
           DISPLAY "[" FULL-N "] " P.
           IF FUNCTION TRIM(FIRST-N) = "Grace" DISPLAY "SAME".
           MOVE FUNCTION TRIM(PADDED) TO FULL-N.
           DISPLAY "[" FULL-N "]".
           DISPLAY "[" FUNCTION TRIM("no spaces") "]".
           DISPLAY FUNCTION LENGTH(FUNCTION TRIM(FIRST-N)).
           STOP RUN.
