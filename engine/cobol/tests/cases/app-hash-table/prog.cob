       IDENTIFICATION DIVISION.
       PROGRAM-ID. HASHTAB.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  TABLE-SIZE              PIC 9(4) COMP VALUE 13.
       01  HASH-TABLE.
           05  SLOT OCCURS 13 TIMES.
               10  SLOT-STATE      PIC X VALUE "E".
                   88  SLOT-EMPTY  VALUE "E".
                   88  SLOT-USED   VALUE "U".
                   88  SLOT-GONE   VALUE "D".
               10  SLOT-KEY        PIC X(8) VALUE SPACES.
               10  SLOT-DATA       PIC 9(4) VALUE ZERO.
       01  KEY-AREA.
           05  KEY-TEXT            PIC X(8).
           05  KEY-CHARS REDEFINES KEY-TEXT PIC X OCCURS 8.
       01  HASH-NO                 PIC 9(8) COMP.
       01  HOME-SLOT               PIC 9(4) COMP.
       01  S                       PIC 9(4) COMP.
       01  FREE-SLOT               PIC 9(4) COMP.
       01  PROBES                  PIC 99.
       01  TOTAL-PROBES            PIC 9(4) VALUE 0.
       01  USED-COUNT              PIC 99 VALUE 0.
       01  I                       PIC 99 COMP.
       01  FOUND-SW                PIC X.
           88  KEY-FOUND           VALUE "Y".
           88  KEY-NOT-FOUND       VALUE "N".
       01  SCRIPT-DATA.
           05  FILLER PIC X(13) VALUE "PAPPLE   0011".
           05  FILLER PIC X(13) VALUE "PBANANA  0022".
           05  FILLER PIC X(13) VALUE "PCHERRY  0033".
           05  FILLER PIC X(13) VALUE "PDATE    0044".
           05  FILLER PIC X(13) VALUE "PAPPLE   0099".
           05  FILLER PIC X(13) VALUE "GBANANA  0000".
           05  FILLER PIC X(13) VALUE "GFIG     0000".
           05  FILLER PIC X(13) VALUE "PELPPA   0055".
           05  FILLER PIC X(13) VALUE "PLEMON   0066".
           05  FILLER PIC X(13) VALUE "PMELON   0077".
           05  FILLER PIC X(13) VALUE "DLEMON   0000".
           05  FILLER PIC X(13) VALUE "GMELON   0000".
           05  FILLER PIC X(13) VALUE "PNOMEL   0088".
           05  FILLER PIC X(13) VALUE "DPEAR    0000".
           05  FILLER PIC X(13) VALUE "PGRAPE   0001".
           05  FILLER PIC X(13) VALUE "PKIWI    0002".
           05  FILLER PIC X(13) VALUE "PLIME    0003".
           05  FILLER PIC X(13) VALUE "PMANGO   0004".
           05  FILLER PIC X(13) VALUE "POLIVE   0005".
           05  FILLER PIC X(13) VALUE "PPEAR    0006".
           05  FILLER PIC X(13) VALUE "PPLUM    0007".
           05  FILLER PIC X(13) VALUE "GPLUM    0000".
       01  SCRIPT REDEFINES SCRIPT-DATA.
           05  STEP-ENTRY OCCURS 22 INDEXED BY SX.
               10  STEP-OP         PIC X.
               10  STEP-KEY        PIC X(8).
               10  STEP-DATA       PIC 9(4).
       01  LOAD-FACTOR             PIC ZZ9.9.
       PROCEDURE DIVISION.
       RUN-SCRIPT.
           PERFORM VARYING SX FROM 1 BY 1 UNTIL SX > 22
               MOVE STEP-KEY (SX) TO KEY-TEXT
               EVALUATE STEP-OP (SX)
                   WHEN "P" PERFORM PUT-KEY
                   WHEN "G" PERFORM GET-KEY
                   WHEN "D" PERFORM DELETE-KEY
               END-EVALUATE
           END-PERFORM.
           PERFORM VARYING S FROM 1 BY 1 UNTIL S > TABLE-SIZE
               DISPLAY S " " SLOT-STATE (S) " " SLOT-KEY (S) " "
                   SLOT-DATA (S)
           END-PERFORM.
           COMPUTE LOAD-FACTOR ROUNDED = USED-COUNT * 100 / TABLE-SIZE.
           DISPLAY "LOAD " LOAD-FACTOR "%, PROBES " TOTAL-PROBES.
           STOP RUN.
       COMPUTE-HASH.
           MOVE 7 TO HASH-NO.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 8
               COMPUTE HASH-NO = HASH-NO + I * (FUNCTION ORD
                   (KEY-CHARS (I)) - 1)
           END-PERFORM.
           COMPUTE HOME-SLOT = FUNCTION MOD (HASH-NO, TABLE-SIZE) + 1.
       LOCATE-KEY.
           PERFORM COMPUTE-HASH.
           MOVE HOME-SLOT TO S.
           MOVE 0 TO FREE-SLOT PROBES.
           SET KEY-NOT-FOUND TO TRUE.
           PERFORM UNTIL PROBES = TABLE-SIZE
               ADD 1 TO PROBES
               EVALUATE TRUE
                   WHEN SLOT-USED (S) AND SLOT-KEY (S) = KEY-TEXT
                       SET KEY-FOUND TO TRUE
                       EXIT PERFORM
                   WHEN SLOT-EMPTY (S)
                       IF FREE-SLOT = 0 MOVE S TO FREE-SLOT END-IF
                       EXIT PERFORM
                   WHEN SLOT-GONE (S)
                       IF FREE-SLOT = 0 MOVE S TO FREE-SLOT END-IF
               END-EVALUATE
               ADD 1 TO S
               IF S > TABLE-SIZE MOVE 1 TO S END-IF
           END-PERFORM.
           ADD PROBES TO TOTAL-PROBES.
       PUT-KEY.
           PERFORM LOCATE-KEY.
           IF KEY-FOUND
               DISPLAY "PUT " KEY-TEXT " OLD " SLOT-DATA (S) " NEW "
                   STEP-DATA (SX)
               MOVE STEP-DATA (SX) TO SLOT-DATA (S)
           ELSE
               IF FREE-SLOT = 0
                   DISPLAY "PUT " KEY-TEXT " TABLE IS FULL"
               ELSE
                   SET SLOT-USED (FREE-SLOT) TO TRUE
                   MOVE KEY-TEXT TO SLOT-KEY (FREE-SLOT)
                   MOVE STEP-DATA (SX) TO SLOT-DATA (FREE-SLOT)
                   ADD 1 TO USED-COUNT
                   DISPLAY "PUT " KEY-TEXT " HOME " HOME-SLOT
                       " SLOT " FREE-SLOT " PROBES " PROBES
               END-IF
           END-IF.
       GET-KEY.
           PERFORM LOCATE-KEY.
           IF KEY-FOUND
               DISPLAY "GET " KEY-TEXT " = " SLOT-DATA (S)
                   " PROBES " PROBES
           ELSE
               DISPLAY "GET " KEY-TEXT " NOT THERE, PROBES " PROBES
           END-IF.
       DELETE-KEY.
           PERFORM LOCATE-KEY.
           IF KEY-FOUND
               SET SLOT-GONE (S) TO TRUE
               SUBTRACT 1 FROM USED-COUNT
               DISPLAY "DEL " KEY-TEXT " FROM SLOT " S
           ELSE
               DISPLAY "DEL " KEY-TEXT " NOT THERE"
           END-IF.
