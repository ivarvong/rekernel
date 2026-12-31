       IDENTIFICATION DIVISION.
       PROGRAM-ID. OPTL.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT OPTIONAL MAYBE-IN ASSIGN "maybe-in.txt"
               ORGANIZATION LINE SEQUENTIAL FILE STATUS A-ST.
           SELECT OPTIONAL MAYBE-EXT ASSIGN "maybe-ext.txt"
               ORGANIZATION LINE SEQUENTIAL FILE STATUS B-ST.
           SELECT OPTIONAL THERE-F ASSIGN "present.txt"
               ORGANIZATION LINE SEQUENTIAL FILE STATUS C-ST.
       DATA DIVISION.
       FILE SECTION.
       FD  MAYBE-IN.
       01  IN-REC       PIC X(10).
       FD  MAYBE-EXT.
       01  EXT-REC      PIC X(10).
       FD  THERE-F.
       01  PRES-REC     PIC X(10).
       WORKING-STORAGE SECTION.
       01  A-ST         PIC XX.
       01  B-ST         PIC XX.
       01  C-ST         PIC XX.
       PROCEDURE DIVISION.
       GO-ON.
           OPEN INPUT MAYBE-IN.
           DISPLAY "INPUT, ABSENT  " A-ST.
           READ MAYBE-IN
               AT END DISPLAY "FIRST READ ENDS " A-ST
               NOT AT END DISPLAY "GOT " IN-REC.
           CLOSE MAYBE-IN.
           DISPLAY "CLOSED         " A-ST.
           OPEN EXTEND MAYBE-EXT.
           DISPLAY "EXTEND, ABSENT " B-ST.
           WRITE EXT-REC FROM "ONE".
           CLOSE MAYBE-EXT.
           OPEN EXTEND MAYBE-EXT.
           DISPLAY "EXTEND, THERE  " B-ST.
           WRITE EXT-REC FROM "TWO".
           CLOSE MAYBE-EXT.
           OPEN INPUT THERE-F.
           DISPLAY "INPUT, THERE   " C-ST.
           READ THERE-F AT END DISPLAY "EMPTY"
               NOT AT END DISPLAY "GOT " PRES-REC.
           CLOSE THERE-F.
           STOP RUN.
