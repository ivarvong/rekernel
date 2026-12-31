       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNCUR.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  NOW-X.
           05  N-YYYY     PIC 9(4).
           05  N-MM       PIC 99.
           05  N-DD       PIC 99.
           05  N-HH       PIC 99.
           05  N-MI       PIC 99.
           05  N-SS       PIC 99.
           05  N-CC       PIC 99.
           05  N-SIGN     PIC X.
           05  N-ZH       PIC 99.
           05  N-ZM       PIC 99.
       01  WHEN-X         PIC X(21).
       01  TODAY          PIC 9(8).
       PROCEDURE DIVISION.
       MAIN.
           MOVE FUNCTION CURRENT-DATE TO NOW-X.
           DISPLAY "LENGTH " FUNCTION LENGTH(FUNCTION CURRENT-DATE).
           IF NOW-X(1:16) IS NUMERIC DISPLAY "DIGITS OK".
           IF N-YYYY > 2023 DISPLAY "YEAR OK".
           IF N-MM > 0 AND < 13 DISPLAY "MONTH OK".
           IF N-DD > 0 AND < 32 DISPLAY "DAY OK".
           IF N-HH < 24 AND N-MI < 60 AND N-SS < 61 DISPLAY "TIME OK".
           IF N-SIGN = "+" OR "-" DISPLAY "ZONE OK".
           MOVE FUNCTION WHEN-COMPILED TO WHEN-X.
           IF WHEN-X(1:8) IS NUMERIC DISPLAY "COMPILED OK".
           ACCEPT TODAY FROM DATE YYYYMMDD.
           IF TODAY >= NOW-X(1:8) DISPLAY "ACCEPT AGREES".
           STOP RUN.
