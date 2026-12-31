       IDENTIFICATION DIVISION.
       PROGRAM-ID. EDITV.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  E1        PIC ZZ9V99.
       01  E2        PIC ZZZV99-.
       01  E3        PIC $$9V9.
       01  E4        PIC 99B99V99.
       01  NUM       PIC S9(4)V99.
       PROCEDURE DIVISION.
       MAIN.
           MOVE 123.45 TO E1 E2 E3 E4.
           DISPLAY "[" E1 "] [" E2 "] [" E3 "] [" E4 "]".
           MOVE -0.75 TO E1 E2 E3 E4.
           DISPLAY "[" E1 "] [" E2 "] [" E3 "] [" E4 "]".
           MOVE -98.7 TO E1 E2 E3 E4.
           DISPLAY "[" E1 "] [" E2 "] [" E3 "] [" E4 "]".
           MOVE E1 TO NUM. DISPLAY "BACK " NUM.
           MOVE E2 TO NUM. DISPLAY "BACK " NUM.
           MOVE E3 TO NUM. DISPLAY "BACK " NUM.
           MOVE E4 TO NUM. DISPLAY "BACK " NUM.
           STOP RUN.
