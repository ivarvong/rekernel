       IDENTIFICATION DIVISION.
       PROGRAM-ID. MAINCON.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       77  N               PIC 9(3) VALUE 5.
       77  T               PIC X(6) VALUE "KEEPME".
       77  R               PIC 9(3) VALUE 0.
       PROCEDURE DIVISION.
       START-HERE.
           CALL "SUBCON" USING BY CONTENT N T BY REFERENCE R
           DISPLAY "1: " N " " T " " R
           CALL "SUBCON" USING BY REFERENCE N BY CONTENT T
               BY REFERENCE R
           DISPLAY "2: " N " " T " " R
           CALL "SUBCON" USING BY CONTENT N "LITERA" BY REFERENCE R
           DISPLAY "3: " N " " T " " R
           CALL "SUBCON" USING N T R
           DISPLAY "4: " N " " T " " R
           STOP RUN.
       END PROGRAM MAINCON.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. SUBCON.
       DATA DIVISION.
       LINKAGE SECTION.
       77  LN              PIC 9(3).
       77  LT              PIC X(6).
       77  LR              PIC 9(3).
       PROCEDURE DIVISION USING LN LT LR.
       WORK-PARA.
           DISPLAY "   IN: " LN " " LT
           ADD 100 TO LN
           MOVE LN TO LR
           MOVE "GONE" TO LT
           EXIT PROGRAM.
       END PROGRAM SUBCON.
