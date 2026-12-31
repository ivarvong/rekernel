       IDENTIFICATION DIVISION.
       PROGRAM-ID. ZIPFIND.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT ZIP-FILE ASSIGN TO "zips.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  ZIP-FILE.
       01  ZIP-REC.
           05  ZR-CODE             PIC 9(5).
           05  ZR-PLACE            PIC X(20).
       WORKING-STORAGE SECTION.
       01  WS-FLAGS.
           05  WS-EOF              PIC X VALUE "N".
               88  ZIP-EOF         VALUE "Y".
           05  WS-FOUND            PIC X.
               88  FOUND           VALUE "Y" FALSE "N".
       01  ZIP-COUNT               PIC 9(3) COMP VALUE 0.
       01  ZIP-TABLE.
           05  ZIP-ENTRY OCCURS 1 TO 50 TIMES DEPENDING ON ZIP-COUNT
                   ASCENDING KEY IS ZIP-CODE
                   INDEXED BY ZIP-IX.
               10  ZIP-CODE        PIC 9(5).
               10  ZIP-PLACE       PIC X(20).
       01  LOW-IX                  PIC S9(4) COMP.
       01  HIGH-IX                 PIC S9(4) COMP.
       01  MID-IX                  PIC S9(4) COMP.
       01  PROBES                  PIC 99.
       01  PROBE-TOTAL             PIC 999 VALUE 0.
       01  WANTED                  PIC 9(5).
       01  WANTED-LIST             PIC X(45) VALUE
           "100019999900501113540000160614941099654120037".
       01  FILLER REDEFINES WANTED-LIST.
           05  WANTED-ITEM         PIC 9(5) OCCURS 9.
       01  WX                      PIC 99.
       01  LAST-CODE               PIC 9(5) VALUE 0.
       01  TABLE-BYTES             PIC 9(5).
       PROCEDURE DIVISION.
       MAIN-SECTION SECTION.
       BEGIN.
           OPEN INPUT ZIP-FILE
           PERFORM LOAD-ONE UNTIL ZIP-EOF
           CLOSE ZIP-FILE
           COMPUTE TABLE-BYTES = FUNCTION LENGTH (ZIP-TABLE)
           DISPLAY "LOADED " ZIP-COUNT " ENTRIES, " TABLE-BYTES " BYTES"
           PERFORM VARYING WX FROM 1 BY 1 UNTIL WX > 9
               MOVE WANTED-ITEM (WX) TO WANTED
               PERFORM BY-SEARCH-ALL
               PERFORM BY-HAND
           END-PERFORM
           DISPLAY "PROBES IN ALL " PROBE-TOTAL
           STOP RUN.
       LOAD-ONE.
           READ ZIP-FILE
               AT END SET ZIP-EOF TO TRUE
               NOT AT END
                   IF ZR-CODE > LAST-CODE
                       ADD 1 TO ZIP-COUNT
                       MOVE ZIP-REC TO ZIP-ENTRY (ZIP-COUNT)
                       MOVE ZR-CODE TO LAST-CODE
                   ELSE
                       DISPLAY "NOT IN ORDER: " ZR-CODE
                   END-IF
           END-READ.
       BY-SEARCH-ALL.
           SEARCH ALL ZIP-ENTRY
               AT END
                   DISPLAY WANTED " NOT IN TABLE"
               WHEN ZIP-CODE (ZIP-IX) = WANTED
                   DISPLAY WANTED " " ZIP-PLACE (ZIP-IX)
           END-SEARCH.
       BY-HAND.
           SET FOUND TO FALSE
           MOVE 1 TO LOW-IX
           MOVE ZIP-COUNT TO HIGH-IX
           MOVE 0 TO PROBES
           PERFORM UNTIL FOUND OR LOW-IX > HIGH-IX
               ADD 1 TO PROBES
               COMPUTE MID-IX = (LOW-IX + HIGH-IX) / 2
               EVALUATE TRUE
                   WHEN ZIP-CODE (MID-IX) = WANTED
                       SET FOUND TO TRUE
                   WHEN ZIP-CODE (MID-IX) < WANTED
                       COMPUTE LOW-IX = MID-IX + 1
                   WHEN OTHER
                       COMPUTE HIGH-IX = MID-IX - 1
               END-EVALUATE
           END-PERFORM
           ADD PROBES TO PROBE-TOTAL
           IF FOUND
               DISPLAY "      ENTRY " MID-IX " AFTER " PROBES " PROBES"
           ELSE
               DISPLAY "      GOES BEFORE " LOW-IX " AFTER " PROBES
                   " PROBES"
           END-IF.
