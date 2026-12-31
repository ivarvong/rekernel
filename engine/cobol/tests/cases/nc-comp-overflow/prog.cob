       IDENTIFICATION DIVISION.
       PROGRAM-ID. BINWRAP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  B2      PIC S9(2) COMP VALUE 99.
       01  B4      PIC S9(4) COMP VALUE 9999.
       01  B9      PIC S9(9) COMP VALUE 999999999.
       01  BU      PIC 9(4)  COMP VALUE 0.
       01  R       PIC S9(12).
       PROCEDURE DIVISION.
       MAIN.
           MOVE 100 TO B2.            DISPLAY "MOVE 100     " B2.
           MOVE 12345 TO B4.          DISPLAY "MOVE 12345   " B4.
           MOVE 1234567890 TO B9.     DISPLAY "MOVE 10 DIG  " B9.
           MOVE 9999 TO B4.
           ADD 1 TO B4 ON SIZE ERROR DISPLAY "SIZE ERROR".
           DISPLAY "STILL        " B4.
           MOVE 70000 TO R.
           MOVE R TO B4 BU.           DISPLAY "FROM 70000   " B4 " " BU.
           COMPUTE R = B4 - 1.        DISPLAY "MINUS 1      " R.
           COMPUTE B4 = 200 * 45.     DISPLAY "9000         " B4.
           COMPUTE R = B4 * B4 * B9.  DISPLAY "BIG PRODUCT  " R.
           STOP RUN.
