       IDENTIFICATION DIVISION.
       PROGRAM-ID. FIGURES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  FX           PIC X(4).
       01  FN           PIC 9(4).
       01  FS           PIC S9(3)V9 COMP-3.
       01  FG.
           05  FG-1     PIC X(2).
           05  FG-2     PIC 9(3).
       01  CODE-1       PIC 9(3).
       PROCEDURE DIVISION.
       FIGURATIVE.
           MOVE ZERO TO FX FN FS FG.
           DISPLAY "ZERO    [" FX "][" FN "][" FS "][" FG "]".
           MOVE SPACE TO FX FG.
           DISPLAY "SPACE   [" FX "][" FG "]".
           MOVE QUOTES TO FX.
           DISPLAY "QUOTES  [" FX "]".
           MOVE ALL "12" TO FX FN FG.
           DISPLAY "ALL 12  [" FX "][" FN "][" FG "]".
           MOVE ALL "7" TO FN.
           DISPLAY "ALL 7   [" FN "]".
           MOVE ALL ZEROS TO FX.
           DISPLAY "ALL ZEROS [" FX "]".
           MOVE HIGH-VALUES TO FX.
           COMPUTE CODE-1 = FUNCTION ORD(FX(1:1)) - 1.
           DISPLAY "HIGH-VALUE CODE " CODE-1.
           IF FX = HIGH-VALUES DISPLAY "EQUAL HIGH-VALUES".
           MOVE LOW-VALUE TO FX.
           COMPUTE CODE-1 = FUNCTION ORD(FX(4:1)) - 1.
           DISPLAY "LOW-VALUE CODE  " CODE-1.
           IF FX = LOW-VALUES AND FX < SPACES DISPLAY "LOWEST".
           MOVE "0000" TO FX.
           IF FX = ZEROS DISPLAY "TEXT ZEROS EQUAL ZEROS".
           IF FX = ALL "0" DISPLAY "ALL 0 TOO".
           IF ZERO = FN DISPLAY "NOT SEEN" ELSE DISPLAY "FN NOT ZERO".
           STOP RUN.
