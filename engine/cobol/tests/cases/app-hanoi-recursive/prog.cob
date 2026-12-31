       IDENTIFICATION DIVISION.
       PROGRAM-ID. HANOI-MAIN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  DISKS                   PIC 99.
       01  MOVES                   PIC 9(6) IS GLOBAL VALUE 0.
       01  QUIET                   PIC X VALUE "N".
       01  TOWERS.
           05  TOWER OCCURS 3.
               10  HEIGHT          PIC 99.
               10  DISK            PIC 99 OCCURS 10.
       01  PEG-A                   PIC 9 VALUE 1.
       01  PEG-B                   PIC 9 VALUE 2.
       01  PEG-C                   PIC 9 VALUE 3.
       01  I                       PIC 99.
       01  EXPECTED                PIC 9(6).
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM VARYING DISKS FROM 1 BY 1 UNTIL DISKS > 9
               PERFORM SET-UP
               MOVE 0 TO MOVES
               IF DISKS > 3 MOVE "Y" TO QUIET END-IF
               CALL "HANOI" USING DISKS PEG-A PEG-C PEG-B
                                  TOWERS QUIET MOVES
               COMPUTE EXPECTED = 2 ** DISKS - 1
               DISPLAY DISKS " DISKS: " MOVES " MOVES, EXPECTED "
                   EXPECTED
                   ", HEIGHTS " HEIGHT (1) " " HEIGHT (2) " " HEIGHT (3)
           END-PERFORM.
           GOBACK.
       SET-UP.
           MOVE ZEROS TO TOWERS.
           MOVE DISKS TO HEIGHT (1).
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > DISKS
               COMPUTE DISK (1, I) = DISKS - I + 1
           END-PERFORM.
       END PROGRAM HANOI-MAIN.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. HANOI IS RECURSIVE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  CALLS                   PIC 9(8) VALUE 0.
       LOCAL-STORAGE SECTION.
       01  LESS-ONE                PIC 99.
       01  D                       PIC 99.
       LINKAGE SECTION.
       01  L-N                     PIC 99.
       01  L-FROM                  PIC 9.
       01  L-TO                    PIC 9.
       01  L-VIA                   PIC 9.
       01  L-TOWERS.
           05  L-TOWER OCCURS 3.
               10  L-HEIGHT        PIC 99.
               10  L-DISK          PIC 99 OCCURS 10.
       01  L-QUIET                 PIC X.
       01  L-MOVES                 PIC 9(6).
       PROCEDURE DIVISION USING L-N L-FROM L-TO L-VIA
                                L-TOWERS L-QUIET L-MOVES.
       MOVE-TOWER.
           ADD 1 TO CALLS
           IF L-N = 0
               GOBACK
           END-IF
           SUBTRACT 1 FROM L-N GIVING LESS-ONE
           CALL "HANOI" USING LESS-ONE L-FROM L-VIA L-TO
                              L-TOWERS L-QUIET L-MOVES
           MOVE L-DISK (L-FROM, L-HEIGHT (L-FROM)) TO D
           SUBTRACT 1 FROM L-HEIGHT (L-FROM)
           ADD 1 TO L-HEIGHT (L-TO)
           IF L-HEIGHT (L-TO) > 1
               IF L-DISK (L-TO, L-HEIGHT (L-TO) - 1) < D
                   DISPLAY "ILLEGAL MOVE OF " D
               END-IF
           END-IF
           MOVE D TO L-DISK (L-TO, L-HEIGHT (L-TO))
           ADD 1 TO L-MOVES
           IF L-QUIET NOT = "Y"
               DISPLAY "  DISK " D " FROM " L-FROM " TO " L-TO
           END-IF
           CALL "HANOI" USING LESS-ONE L-VIA L-TO L-FROM
                              L-TOWERS L-QUIET L-MOVES
           IF L-N = 9
               DISPLAY "CALLS SO FAR " CALLS
           END-IF
           GOBACK.
       END PROGRAM HANOI.
