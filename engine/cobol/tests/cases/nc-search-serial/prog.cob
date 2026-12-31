       IDENTIFICATION DIVISION.
       PROGRAM-ID. SRCH1.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  STATES.
           05  FILLER   PIC X(24) VALUE "NYALBMEAUGNCRALORSALCASA".
       01  FILLER REDEFINES STATES.
           05  STATE-E  OCCURS 5 TIMES INDEXED BY SX.
               10  ST-CODE   PIC XX.
               10  ST-CAP    PIC XXX.
       01  POPS.
           05  POP      PIC 9(3) OCCURS 5 INDEXED BY PX.
       01  WANTED       PIC XX.
       01  CNT          PIC 99.
       PROCEDURE DIVISION.
       SEARCHING.
           MOVE "840001010004039" TO POPS.
           MOVE "NC" TO WANTED PERFORM LOOK-UP.
           MOVE "TX" TO WANTED PERFORM LOOK-UP.
           MOVE "NY" TO WANTED PERFORM LOOK-UP.
           SET PX TO 1.
           SEARCH POP
               WHEN POP(PX) < 5
                   SET CNT TO PX
                   DISPLAY "FIRST SMALL " CNT " " POP(PX)
               WHEN POP(PX) > 900
                   DISPLAY "LARGE"
           END-SEARCH.
           SET PX UP BY 1.
           SEARCH POP
               AT END DISPLAY "NO OTHER"
               WHEN POP(PX) < 5
                   SET CNT TO PX
                   DISPLAY "NEXT SMALL  " CNT " " POP(PX)
           END-SEARCH.
           SET PX SX TO 1.
           SEARCH STATE-E VARYING PX
               WHEN ST-CODE(SX) = "OR"
                   DISPLAY "BOTH MOVED  " ST-CAP(SX) " " POP(PX)
           END-SEARCH.
           SET SX TO 4.
           SEARCH STATE-E
               AT END DISPLAY "NY IS BEFORE THE START"
               WHEN ST-CODE(SX) = "NY" DISPLAY "FOUND".
           STOP RUN.
       LOOK-UP.
           SET SX TO 1.
           SEARCH STATE-E
               AT END DISPLAY WANTED " NOT FOUND"
               WHEN ST-CODE(SX) = WANTED
                   SET CNT TO SX
                   DISPLAY WANTED " AT " CNT " CAPITAL " ST-CAP(SX).
