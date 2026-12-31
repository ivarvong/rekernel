       IDENTIFICATION DIVISION.
       PROGRAM-ID. SEARCH2D.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WAREHOUSE.
           05  AISLE OCCURS 3 TIMES INDEXED BY AX.
               10  AISLE-NAME   PIC X(2).
               10  BIN OCCURS 4 TIMES INDEXED BY BX.
                   15  BIN-PART PIC X(3).
       01  LOOKING-FOR          PIC X(3).
       01  A-NO                 PIC 9.
       01  B-NO                 PIC 9.
       01  FOUND-SW             PIC X.
       PROCEDURE DIVISION.
       MAIN.
           MOVE "A1NUTBLTSCRWSHA2NALTAPGLUPINA3SAWHAMNUTAXE"
               TO WAREHOUSE.
           MOVE "GLU" TO LOOKING-FOR PERFORM HUNT.
           MOVE "NUT" TO LOOKING-FOR PERFORM HUNT.
           MOVE "AXE" TO LOOKING-FOR PERFORM HUNT.
           MOVE "ROD" TO LOOKING-FOR PERFORM HUNT.
           STOP RUN.
       HUNT.
           MOVE "N" TO FOUND-SW.
           PERFORM VARYING AX FROM 1 BY 1 UNTIL AX > 3
               SET BX TO 1
               SEARCH BIN
                   WHEN BIN-PART(AX BX) = LOOKING-FOR
                       SET A-NO TO AX
                       SET B-NO TO BX
                       DISPLAY LOOKING-FOR " IN " AISLE-NAME(AX)
                           " POSITION " A-NO "," B-NO
                       MOVE "Y" TO FOUND-SW
               END-SEARCH
           END-PERFORM.
           IF FOUND-SW = "N" DISPLAY LOOKING-FOR " IS NOWHERE".
