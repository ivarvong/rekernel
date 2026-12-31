       IDENTIFICATION DIVISION.
       PROGRAM-ID. ADDMORE.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT LOG-FILE ASSIGN "log.txt"
               ORGANIZATION LINE SEQUENTIAL STATUS LS.
           SELECT BIN-FILE ASSIGN "bin.dat"
               ORGANIZATION SEQUENTIAL STATUS BS.
       DATA DIVISION.
       FILE SECTION.
       FD  LOG-FILE.
       01  LOG-LINE     PIC X(20).
       FD  BIN-FILE.
       01  BIN-REC      PIC 9(4).
       WORKING-STORAGE SECTION.
       01  LS           PIC XX.
       01  BS           PIC XX.
       01  PASS         PIC 9.
       01  J            PIC 9(4) VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT LOG-FILE BIN-FILE
           CLOSE LOG-FILE BIN-FILE
           PERFORM APPEND VARYING PASS FROM 1 BY 1 UNTIL PASS > 3
           OPEN EXTEND LOG-FILE
           CLOSE LOG-FILE
           PERFORM SHOW-ALL
           STOP RUN.
       APPEND.
           OPEN EXTEND LOG-FILE BIN-FILE
           DISPLAY "PASS " PASS " OPEN " LS " " BS
           MOVE SPACES TO LOG-LINE
           STRING "pass number " PASS INTO LOG-LINE
           WRITE LOG-LINE
           PERFORM PASS TIMES
               ADD 1 TO J
               MOVE J TO BIN-REC
               WRITE BIN-REC
           END-PERFORM
           CLOSE LOG-FILE, BIN-FILE.
       SHOW-ALL.
           OPEN INPUT LOG-FILE
           PERFORM UNTIL LS = "10"
               READ LOG-FILE
                   NOT AT END DISPLAY "LOG " LOG-LINE
               END-READ
           END-PERFORM
           CLOSE LOG-FILE
           OPEN INPUT BIN-FILE
           PERFORM UNTIL BS = "10"
               READ BIN-FILE
                   NOT AT END DISPLAY "BIN " BIN-REC
               END-READ
           END-PERFORM
           CLOSE BIN-FILE.
