       IDENTIFICATION DIVISION.
       PROGRAM-ID. BADENDIF.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  N      PIC 9 VALUE 3.
       PROCEDURE DIVISION.
       MAIN.
           IF N = 3
               DISPLAY "THREE".
               DISPLAY "STILL THREE"
           END-IF.
           STOP RUN.
