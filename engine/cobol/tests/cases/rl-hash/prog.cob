       IDENTIFICATION DIVISION.
       PROGRAM-ID. RELHASH.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT HASH-F ASSIGN TO "hash.rel"
               ORGANIZATION IS RELATIVE
               ACCESS MODE IS RANDOM
               RELATIVE KEY IS BUCKET
               FILE STATUS IS HS.
       DATA DIVISION.
       FILE SECTION.
       FD  HASH-F.
       01  HASH-REC.
           05  H-KEY          PIC 9(4).
           05  H-DATA         PIC X(6).
       WORKING-STORAGE SECTION.
       01  HS                 PIC XX.
       01  BUCKET             PIC 9(4) COMP.
       01  B-SHOW             PIC Z9.
       01  PROBES             PIC 99.
       01  THE-KEY            PIC 9(4).
       01  THE-DATA           PIC X(6).
       01  KEYS-T VALUE "11001211233400231100".
           05  KEY-E          PIC 9(4) OCCURS 5.
       01  I                  PIC 9.
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT HASH-F
           PERFORM VARYING BUCKET FROM 1 BY 1 UNTIL BUCKET > 11
               MOVE 0 TO H-KEY
               MOVE "EMPTY" TO H-DATA
               WRITE HASH-REC INVALID KEY DISPLAY "?" END-WRITE
           END-PERFORM
           CLOSE HASH-F
           OPEN I-O HASH-F
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 5
               MOVE KEY-E(I) TO THE-KEY
               MOVE SPACES TO THE-DATA
               STRING "D" I DELIMITED BY SIZE INTO THE-DATA
               PERFORM FIND-SLOT
               MOVE BUCKET TO B-SHOW
               IF H-KEY = THE-KEY
                   DISPLAY THE-KEY " ALREADY IN" B-SHOW " " H-DATA
               ELSE
                   MOVE THE-KEY TO H-KEY
                   MOVE THE-DATA TO H-DATA
                   REWRITE HASH-REC
                   DISPLAY THE-KEY " GOES TO " B-SHOW " AFTER "
                       PROBES " " HS
               END-IF
           END-PERFORM
           CLOSE HASH-F
           STOP RUN.
       FIND-SLOT.
           COMPUTE BUCKET = FUNCTION MOD(THE-KEY, 11) + 1
           MOVE 1 TO PROBES
           READ HASH-F
           PERFORM UNTIL H-KEY = 0 OR H-KEY = THE-KEY
               ADD 1 TO BUCKET PROBES
               IF BUCKET > 11 MOVE 1 TO BUCKET END-IF
               READ HASH-F
           END-PERFORM.
