       IDENTIFICATION DIVISION.
       PROGRAM-ID. BUBBLE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  STAFF-DATA.
           05  FILLER PIC X(30) VALUE "KIM   045000LEE   052000BO    ".
           05  FILLER PIC X(30) VALUE "045000ANA   061000ZED   045000".
           05  FILLER PIC X(24) VALUE "AL    052000MIA   030500".
       01  STAFF-TABLE REDEFINES STAFF-DATA.
           05  STAFF OCCURS 7 TIMES INDEXED BY S1.
               10  ST-NAME     PIC X(6).
               10  ST-PAY      PIC 9(6).
       01  TEMP-REC            PIC X(12).
       01  SWAPPED             PIC X.
       01  PASSES              PIC 99 VALUE 0.
       01  SWAPS               PIC 99 VALUE 0.
       01  PAY-ED              PIC ZZZ,ZZ9.
       PROCEDURE DIVISION.
       SORT-IT.
           MOVE "Y" TO SWAPPED.
           PERFORM ONE-PASS UNTIL SWAPPED = "N".
           PERFORM VARYING S1 FROM 1 BY 1 UNTIL S1 > 7
               MOVE ST-PAY(S1) TO PAY-ED
               DISPLAY ST-NAME(S1) " " PAY-ED
           END-PERFORM.
           DISPLAY "PASSES " PASSES " SWAPS " SWAPS.
           STOP RUN.
       ONE-PASS.
           MOVE "N" TO SWAPPED.
           ADD 1 TO PASSES.
           PERFORM VARYING S1 FROM 1 BY 1 UNTIL S1 > 6
               IF ST-PAY(S1) < ST-PAY(S1 + 1)
                  OR (ST-PAY(S1) = ST-PAY(S1 + 1)
                      AND ST-NAME(S1) > ST-NAME(S1 + 1))
                   MOVE STAFF(S1) TO TEMP-REC
                   MOVE STAFF(S1 + 1) TO STAFF(S1)
                   MOVE TEMP-REC TO STAFF(S1 + 1)
                   MOVE "Y" TO SWAPPED
                   ADD 1 TO SWAPS
               END-IF
           END-PERFORM.
