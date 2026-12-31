       IDENTIFICATION DIVISION.
       PROGRAM-ID. TWICE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  N    PIC 9 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM COUNT-UP.
           DISPLAY N.
           STOP RUN.
       COUNT-UP.
           ADD 1 TO N.
       SHOW-IT.
           DISPLAY N.
       COUNT-UP.
           ADD 2 TO N.
