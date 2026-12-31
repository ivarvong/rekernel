       IDENTIFICATION DIVISION.
       PROGRAM-ID. FIXSIGN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  BALANCE        PIC S9(4)V9.
       01  L-PLUS         PIC +9(4).9.
       01  L-MINUS        PIC -9(4).9.
       01  T-PLUS         PIC 9(4).9+.
       01  T-MINUS        PIC 9(4).9-.
       01  LZ-PLUS        PIC +Z(3)9.9.
       01  TZ-MINUS       PIC Z(3)9.9-.
       01  LZ-MINUS       PIC -Z,ZZ9.9.
       PROCEDURE DIVISION.
       MAINLINE.
           MOVE 321.4 TO BALANCE.
           DISPLAY "BALANCE POSITIVE". PERFORM REPORT-IT.
           MOVE -321.4 TO BALANCE.
           DISPLAY "BALANCE NEGATIVE". PERFORM REPORT-IT.
           MOVE 0 TO BALANCE.
           DISPLAY "BALANCE ZERO". PERFORM REPORT-IT.
           STOP RUN.
       REPORT-IT.
           MOVE BALANCE TO L-PLUS L-MINUS T-PLUS T-MINUS
                           LZ-PLUS TZ-MINUS LZ-MINUS.
           DISPLAY "  +9(4).9    [" L-PLUS "]".
           DISPLAY "  -9(4).9    [" L-MINUS "]".
           DISPLAY "  9(4).9+    [" T-PLUS "]".
           DISPLAY "  9(4).9-    [" T-MINUS "]".
           DISPLAY "  +Z(3)9.9   [" LZ-PLUS "]".
           DISPLAY "  Z(3)9.9-   [" TZ-MINUS "]".
           DISPLAY "  -Z,ZZ9.9   [" LZ-MINUS "]".
