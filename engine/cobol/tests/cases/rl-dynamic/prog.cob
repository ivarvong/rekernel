       IDENTIFICATION DIVISION.
       PROGRAM-ID. RELDYN.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT SLOTS ASSIGN TO "slots.rel"
               ORGANIZATION IS RELATIVE
               ACCESS MODE IS DYNAMIC
               RELATIVE KEY IS SLOT
               FILE STATUS IS ST.
       DATA DIVISION.
       FILE SECTION.
       FD  SLOTS.
       01  SLOT-REC          PIC X(6).
       WORKING-STORAGE SECTION.
       01  SLOT              PIC 9(5) COMP.
       01  SLOT-D            PIC ZZ9.
       01  ST                PIC XX.
       01  K                 PIC 99.
       PROCEDURE DIVISION.
       0000-MAIN.
           OPEN OUTPUT SLOTS
           PERFORM VARYING K FROM 2 BY 3 UNTIL K > 20
               MOVE K TO SLOT
               MOVE SPACES TO SLOT-REC
               STRING "R" K INTO SLOT-REC
               WRITE SLOT-REC INVALID KEY DISPLAY "BAD" END-WRITE
           END-PERFORM
           CLOSE SLOTS
           OPEN I-O SLOTS
           MOVE 8 TO SLOT
           READ SLOTS INVALID KEY DISPLAY "NO 8" END-READ
           DISPLAY "RANDOM " SLOT-REC
           READ SLOTS NEXT AT END DISPLAY "END" END-READ
           MOVE SLOT TO SLOT-D
           DISPLAY "NEXT   " SLOT-REC " AT" SLOT-D
           MOVE 11 TO SLOT
           DELETE SLOTS INVALID KEY DISPLAY "NO 11" END-DELETE
           MOVE 14 TO SLOT
           REWRITE SLOT-REC FROM "NEW14"
               INVALID KEY DISPLAY "NO 14"
           END-REWRITE
           MOVE 1 TO SLOT
           WRITE SLOT-REC FROM "NEW1"
               INVALID KEY DISPLAY "BAD 1"
           END-WRITE
           MOVE 1 TO SLOT
           START SLOTS KEY IS NOT LESS THAN SLOT
               INVALID KEY DISPLAY "START BAD"
           END-START
           PERFORM UNTIL ST = "10"
               READ SLOTS NEXT RECORD
                   AT END DISPLAY "END " ST
                   NOT AT END
                       MOVE SLOT TO SLOT-D
                       DISPLAY SLOT-D " " SLOT-REC
               END-READ
           END-PERFORM
           CLOSE SLOTS
           STOP RUN.
