       IDENTIFICATION DIVISION.
       PROGRAM-ID. MAINREF.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  A               PIC 9(4) VALUE 10.
       01  B               PIC 9(4) VALUE 32.
       01  TOT             PIC 9(5) VALUE 0.
       01  REC.
           05  NAME        PIC X(10) VALUE "before".
           05  AMT         PIC S9(3)V99 COMP-3 VALUE 1.25.
       PROCEDURE DIVISION.
       MAIN.
           CALL "ADDER" USING A B TOT.
           DISPLAY "TOT IS " TOT.
           ADD 5 TO A.
           CALL "ADDER" USING BY REFERENCE A, B, TOT.
           DISPLAY "TOT IS " TOT.
           CALL "CHANGER" USING REC.
           DISPLAY "NAME " NAME " AMT " AMT.
           STOP RUN.
       END PROGRAM MAINREF.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. ADDER.
       DATA DIVISION.
       LINKAGE SECTION.
       01  X               PIC 9(4).
       01  Y               PIC 9(4).
       01  Z               PIC 9(5).
       PROCEDURE DIVISION USING X Y Z.
       P.
           ADD X Y GIVING Z.
           EXIT PROGRAM.
       END PROGRAM ADDER.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. CHANGER.
       DATA DIVISION.
       LINKAGE SECTION.
       01  L-REC.
           05  L-NAME      PIC X(10).
           05  L-AMT       PIC S9(3)V99 COMP-3.
       PROCEDURE DIVISION USING L-REC.
       P.
           DISPLAY "GOT " L-NAME L-AMT.
           MOVE "after" TO L-NAME.
           MULTIPLY -2 BY L-AMT.
           GOBACK.
       END PROGRAM CHANGER.
