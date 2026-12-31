       IDENTIFICATION DIVISION.
       PROGRAM-ID. TABVAL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  T.
           05  ENTRIES OCCURS 4 TIMES.
               10  E-NAME       PIC X(3) VALUE "new".
               10  E-COUNT      PIC 9(2) VALUE 5.
               10  E-SUB        PIC S9(3) COMP-3 VALUE -1 OCCURS 2.
       01  FLAGS                VALUE "YNYNY".
           05  FLAG             PIC X OCCURS 5.
               88  IS-YES       VALUE "Y".
       01  K                    PIC 9.
       01  YES-COUNT            PIC 9 VALUE 0.
       PROCEDURE DIVISION.
       SHOW-VALUES.
           PERFORM LISTING.
           MOVE "old" TO E-NAME(2). MOVE 77 TO E-COUNT(3).
           ADD 500 TO E-SUB(4 2).
           PERFORM LISTING.
           INITIALIZE ENTRIES(3).
           PERFORM LISTING.
           INITIALIZE T.
           PERFORM LISTING.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 5
               IF IS-YES(K) ADD 1 TO YES-COUNT END-IF
           END-PERFORM.
           DISPLAY "YES " YES-COUNT.
           STOP RUN.
       LISTING.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 4
               DISPLAY K " [" E-NAME(K) "] " E-COUNT(K) " " E-SUB(K 1)
                   " " E-SUB(K 2)
           END-PERFORM.
