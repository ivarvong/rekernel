       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNREPO.
       ENVIRONMENT DIVISION.
       CONFIGURATION SECTION.
       REPOSITORY.
           FUNCTION ALL INTRINSIC.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  A         PIC X(10) VALUE "  hello ".
       01  B         PIC S9(3) VALUE -45.
       01  R         PIC S9(3).
       PROCEDURE DIVISION.
       MAIN.
           DISPLAY "[" TRIM(A) "]".
           DISPLAY "[" UPPER-CASE(TRIM(A)) "]".
           COMPUTE R = ABS(B) + MAX(1, 2, 3).
           DISPLAY R.
           MOVE LENGTH(A) TO R.
           DISPLAY R.
           MOVE MOD(B, 7) TO R.
           DISPLAY R.
           STOP RUN.
