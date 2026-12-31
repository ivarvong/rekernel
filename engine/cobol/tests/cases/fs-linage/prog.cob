       IDENTIFICATION DIVISION.
       PROGRAM-ID. LINAGE1.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT PRT ASSIGN TO "linage.txt"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  PRT
           LINAGE IS 8 LINES
               WITH FOOTING AT 7
               LINES AT TOP 1
               LINES AT BOTTOM 2.
       01  PRT-REC            PIC X(24).
       WORKING-STORAGE SECTION.
       01  N                  PIC 99.
       01  PAGES              PIC 99 VALUE 0.
       01  LC                 PIC 99.
       01  DET.
           03 FILLER          PIC X(7) VALUE "DETAIL ".
           03 DET-N           PIC Z9.
       PROCEDURE DIVISION.
       PRINT-ALL.
           OPEN OUTPUT PRT.
           MOVE LINAGE-COUNTER TO LC.
           DISPLAY "AFTER OPEN " LC.
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 15
               MOVE N TO DET-N
               WRITE PRT-REC FROM DET AFTER ADVANCING 1 LINE
                   AT END-OF-PAGE
                       ADD 1 TO PAGES
                       MOVE LINAGE-COUNTER TO LC
                       DISPLAY "END OF PAGE AT " N " COUNTER " LC
                   NOT AT END-OF-PAGE
                       MOVE LINAGE-COUNTER TO LC
                       DISPLAY "LINE " N " COUNTER " LC
               END-WRITE
           END-PERFORM.
           CLOSE PRT.
           DISPLAY "EOPS " PAGES.
           STOP RUN.
