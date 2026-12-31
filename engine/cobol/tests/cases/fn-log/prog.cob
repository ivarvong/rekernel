       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNLOG.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  R         PIC S9(6)V9(5).
       01  E         PIC -(6)9.9(5).
       01  N         PIC 9(6).
       PROCEDURE DIVISION.
       MAIN.
           COMPUTE R ROUNDED = FUNCTION LOG(1).
           MOVE R TO E. DISPLAY "LN 1      " E.
           COMPUTE R ROUNDED = FUNCTION LOG(10).
           MOVE R TO E. DISPLAY "LN 10     " E.
           COMPUTE R ROUNDED = FUNCTION LOG(0.5).
           MOVE R TO E. DISPLAY "LN .5     " E.
           COMPUTE R ROUNDED = FUNCTION LOG10(1000).
           MOVE R TO E. DISPLAY "LOG10 1000" E.
           COMPUTE R ROUNDED = FUNCTION LOG10(0.002).
           MOVE R TO E. DISPLAY "LOG10 .002" E.
           MOVE 12345 TO N.
           COMPUTE R ROUNDED = FUNCTION LOG10(N).
           MOVE R TO E. DISPLAY "LOG10 N   " E.
           COMPUTE R = FUNCTION INTEGER(FUNCTION LOG10(N)) + 1.
           MOVE R TO E. DISPLAY "DIGITS    " E.
           COMPUTE R ROUNDED = 2 ** 0.5.
           MOVE R TO E. DISPLAY "2 ** .5   " E.
           COMPUTE R ROUNDED = FUNCTION LOG(8) / FUNCTION LOG(2).
           MOVE R TO E. DISPLAY "LOG2 8    " E.
           STOP RUN.
