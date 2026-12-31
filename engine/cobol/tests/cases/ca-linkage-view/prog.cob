       IDENTIFICATION DIVISION.
       PROGRAM-ID. VIEWMAIN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  FULL-DATE         PIC 9(8) VALUE 20240229.
       01  AMOUNT            PIC S9(5)V99 VALUE -123.45.
       01  TEXT-AREA         PIC X(12) VALUE "ONE TWO SIX.".
       PROCEDURE DIVISION.
       MAIN.
           CALL "VIEWER" USING FULL-DATE AMOUNT TEXT-AREA.
           DISPLAY FULL-DATE " " AMOUNT " " TEXT-AREA.
           CALL "VIEWER2" USING TEXT-AREA(5:3).
           DISPLAY TEXT-AREA.
           STOP RUN.
       END PROGRAM VIEWMAIN.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. VIEWER.
       DATA DIVISION.
       LINKAGE SECTION.
       01  D.
           05  D-Y           PIC 9(4).
           05  D-M           PIC 99.
           05  D-D           PIC 99.
       01  AMT               PIC S9(6)V9.
       01  WORDS-3.
           05  W             PIC X(4) OCCURS 3.
       PROCEDURE DIVISION USING D AMT WORDS-3.
       MAIN.
           DISPLAY D-D "." D-M "." D-Y.
           DISPLAY "AMT AS TENTHS " AMT.
           DISPLAY W(3) "|" W(2) "|" W(1).
           MOVE 1 TO D-D.
           MOVE "2.. " TO W(2).
       END PROGRAM VIEWER.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. VIEWER2.
       DATA DIVISION.
       LINKAGE SECTION.
       01  THREE             PIC X(3).
       PROCEDURE DIVISION USING THREE.
       MAIN.
           INSPECT THREE REPLACING ALL "." BY "#".
       END PROGRAM VIEWER2.
