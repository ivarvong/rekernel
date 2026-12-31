       IDENTIFICATION DIVISION.
       PROGRAM-ID. MOVEAA.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SRC-5              PIC X(5) VALUE "ABCDE".
       01  SRC-10             PIC X(10) VALUE "0123456789".
       01  DST-3              PIC X(3).
       01  DST-5              PIC X(5).
       01  DST-8              PIC X(8).
       01  DST-1              PIC X.
       01  DST-A              PIC A(7).
       PROCEDURE DIVISION.
       MAIN-PARA.
           MOVE SRC-5 TO DST-3.
           DISPLAY "SHORTER  [" DST-3 "]".
           MOVE SRC-5 TO DST-5.
           DISPLAY "SAME     [" DST-5 "]".
           MOVE SRC-5 TO DST-8.
           DISPLAY "LONGER   [" DST-8 "]".
           MOVE SRC-5 TO DST-1.
           DISPLAY "ONE      [" DST-1 "]".
           MOVE SRC-10 TO DST-3 DST-5 DST-8.
           DISPLAY "MULTI-3  [" DST-3 "]".
           DISPLAY "MULTI-5  [" DST-5 "]".
           DISPLAY "MULTI-8  [" DST-8 "]".
           MOVE SRC-5 TO DST-A.
           DISPLAY "ALPHABET [" DST-A "]".
           MOVE "  xy" TO DST-8.
           DISPLAY "LEADING  [" DST-8 "]".
           MOVE "" TO DST-3.
           DISPLAY "EMPTY    [" DST-3 "]".
           MOVE "It's a ""quote""" TO DST-8.
           DISPLAY "QUOTES   [" DST-8 "]".
           MOVE SPACES TO DST-8.
           DISPLAY "SPACES   [" DST-8 "]".
           MOVE ALL "xyz" TO DST-8.
           DISPLAY "ALL      [" DST-8 "]".
           STOP RUN.
