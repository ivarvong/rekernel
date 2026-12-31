       IDENTIFICATION DIVISION.
       PROGRAM-ID. GFMAIN.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT TOKENS ASSIGN "tokens.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  TOKENS IS GLOBAL.
       01  TOKEN-REC       PIC X(8).
       WORKING-STORAGE SECTION.
       01  MORE-SW         PIC X GLOBAL VALUE "Y".
       01  N               PIC 9 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           OPEN INPUT TOKENS.
           CALL "GET-TOKEN".
           PERFORM UNTIL MORE-SW = "N"
               ADD 1 TO N
               DISPLAY N " " TOKEN-REC
               CALL "GET-TOKEN"
           END-PERFORM.
           CLOSE TOKENS.
           STOP RUN.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. GET-TOKEN.
       PROCEDURE DIVISION.
       MAIN.
           READ TOKENS AT END MOVE "N" TO MORE-SW
               NOT AT END
                   INSPECT TOKEN-REC CONVERTING "abcdefghij"
                       TO "ABCDEFGHIJ"
           END-READ.
       END PROGRAM GET-TOKEN.
       END PROGRAM GFMAIN.
