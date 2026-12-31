       IDENTIFICATION DIVISION.
       PROGRAM-ID. ALNUM-NUM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  TXT3      PIC X(3) VALUE "123".
       01  TXT6      PIC X(6) VALUE "001234".
       01  TXT9      PIC X(9) VALUE "987654321".
       01  NUM2      PIC 99.
       01  NUM5      PIC 9(5).
       01  NUM52     PIC 9(5)V99.
       01  NUMC      PIC S9(5) COMP.
       01  NUMP      PIC S9(7) COMP-3.
       01  NUME      PIC ZZ,ZZ9.99.
       PROCEDURE DIVISION.
       ONLY-PARA.
           MOVE TXT3 TO NUM2 NUM5 NUM52 NUMC NUMP NUME.
           PERFORM SHOW-NUMS.
           MOVE TXT6 TO NUM2 NUM5 NUM52 NUMC NUMP NUME.
           PERFORM SHOW-NUMS.
           MOVE TXT9 TO NUM2 NUM5 NUM52 NUMC NUMP NUME.
           PERFORM SHOW-NUMS.
           MOVE "42" TO NUM2 NUM5 NUM52 NUMC NUMP NUME.
           PERFORM SHOW-NUMS.
           STOP RUN.
       SHOW-NUMS.
           DISPLAY "99       " NUM2.
           DISPLAY "9(5)     " NUM5.
           DISPLAY "9(5)V99  " NUM52.
           DISPLAY "COMP     " NUMC.
           DISPLAY "COMP-3   " NUMP.
           DISPLAY "EDITED   " NUME.
