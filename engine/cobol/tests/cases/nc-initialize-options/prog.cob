       IDENTIFICATION DIVISION.
       PROGRAM-ID. INITOPT.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  G.
           05  G-A          PIC X(4) VALUE "INIT".
           05  FILLER       PIC X(3) VALUE "---".
           05  G-B          PIC 9(3) VALUE 123.
           05  FILLER       PIC 9(2) VALUE 45.
           05  G-C          PIC X(2).
       PROCEDURE DIVISION.
       ONE-PARA.
           MOVE "zz" TO G-C.
           DISPLAY "START       [" G "]".
           INITIALIZE G.
           DISPLAY "PLAIN       [" G "]".
           INITIALIZE G WITH FILLER.
           DISPLAY "WITH FILLER [" G "]".
           MOVE ALL "9" TO G.
           INITIALIZE G ALL TO VALUE.
           DISPLAY "TO VALUE    [" G "]".
           MOVE ALL "9" TO G.
           INITIALIZE G ALPHANUMERIC TO VALUE.
           DISPLAY "ALNUM VALUE [" G "]".
           MOVE ALL "9" TO G.
           INITIALIZE G NUMERIC TO VALUE THEN TO DEFAULT.
           DISPLAY "NUM+DEFAULT [" G "]".
           STOP RUN.
