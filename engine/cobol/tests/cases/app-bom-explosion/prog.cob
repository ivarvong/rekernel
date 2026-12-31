       IDENTIFICATION DIVISION.
       PROGRAM-ID. BOMEXPL.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT PARTS-FILE ASSIGN TO "PARTS.TXT"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  PARTS-FILE.
       01  PARTS-LINE.
           05  PL-TYPE             PIC X.
           05  PL-REST             PIC X(30).
           05  PL-PART REDEFINES PL-REST.
               10  PP-NUMBER       PIC X(4).
               10  PP-NAME         PIC X(14).
               10  PP-COST         PIC 9(3)V99.
           05  PL-STRUCTURE REDEFINES PL-REST.
               10  PS-PARENT       PIC X(4).
               10  PS-CHILD        PIC X(4).
               10  PS-QTY          PIC 9(3).
       WORKING-STORAGE SECTION.
       01  EOF-SW                  PIC X VALUE "N".
       01  PART-MAX                PIC 99 COMP VALUE 0.
       01  PART-TABLE.
           05  PART-ENTRY OCCURS 20 INDEXED BY PX.
               10  PT-NUMBER       PIC X(4).
               10  PT-NAME         PIC X(14).
               10  PT-COST         PIC 9(3)V99.
               10  PT-NEEDED       PIC 9(5).
       01  LINK-MAX                PIC 99 COMP VALUE 0.
       01  LINK-TABLE.
           05  LINK-ENTRY OCCURS 40 INDEXED BY LX.
               10  LK-PARENT       PIC X(4).
               10  LK-CHILD        PIC X(4).
               10  LK-QTY          PIC 9(3).
       01  STACK-TABLE.
           05  STACK-LEVEL OCCURS 10.
               10  SK-PART         PIC X(4).
               10  SK-LINK         PIC 99 COMP.
               10  SK-QTY          PIC 9(5).
       01  DEPTH                   PIC 99 COMP.
       01  UP-LEVEL                PIC 99 COMP.
       01  DEEPEST                 PIC 99 VALUE 0.
       01  CYCLE-SW                PIC X VALUE "N".
       01  OUT-TEXT                PIC X(50).
       01  OUT-COL                 PIC 99.
       01  QTY-OUT                 PIC ZZ,ZZ9.
       01  COST-WORK               PIC 9(7)V99.
       01  COST-TOTAL              PIC 9(8)V99 VALUE 0.
       01  COST-OUT                PIC ZZZ,ZZ9.99.
       PROCEDURE DIVISION.
       MAIN-LINE.
           OPEN INPUT PARTS-FILE.
           PERFORM UNTIL EOF-SW = "Y"
               READ PARTS-FILE
                   AT END MOVE "Y" TO EOF-SW
                   NOT AT END PERFORM STORE-LINE
               END-READ
           END-PERFORM.
           CLOSE PARTS-FILE.
           DISPLAY "PARTS " PART-MAX " LINKS " LINK-MAX.
           MOVE "BIKE" TO SK-PART (1).
           MOVE 10 TO SK-QTY (1).
           PERFORM EXPLODE THRU EXPLODE-EXIT.
           PERFORM SUMMARY-PART.
           DISPLAY "DEEPEST LEVEL " DEEPEST.
      *    a wheel that contains a bicycle
           ADD 1 TO LINK-MAX.
           MOVE "RIM BIKE001" TO LINK-ENTRY (LINK-MAX).
           MOVE "WHEL" TO SK-PART (1).
           MOVE 1 TO SK-QTY (1).
           PERFORM EXPLODE THRU EXPLODE-EXIT.
           STOP RUN.
       STORE-LINE.
           EVALUATE PL-TYPE
               WHEN "P"
                   ADD 1 TO PART-MAX
                   MOVE PP-NUMBER TO PT-NUMBER (PART-MAX)
                   MOVE PP-NAME TO PT-NAME (PART-MAX)
                   MOVE PP-COST TO PT-COST (PART-MAX)
                   MOVE 0 TO PT-NEEDED (PART-MAX)
               WHEN "S"
                   ADD 1 TO LINK-MAX
                   MOVE PL-REST (1:11) TO LINK-ENTRY (LINK-MAX)
               WHEN OTHER
                   CONTINUE
           END-EVALUATE.
       EXPLODE.
           MOVE 1 TO DEPTH.
           MOVE "N" TO CYCLE-SW.
           MOVE 0 TO SK-LINK (1).
           DISPLAY "EXPLOSION OF " SK-PART (1).
       EXPLODE-NEXT.
           ADD 1 TO SK-LINK (DEPTH).
           IF SK-LINK (DEPTH) > LINK-MAX
               SUBTRACT 1 FROM DEPTH
               IF DEPTH = 0
                   GO TO EXPLODE-EXIT
               ELSE
                   GO TO EXPLODE-NEXT.
           SET LX TO SK-LINK (DEPTH).
           IF LK-PARENT (LX) NOT = SK-PART (DEPTH) GO TO EXPLODE-NEXT.
           PERFORM VARYING UP-LEVEL FROM 1 BY 1 UNTIL UP-LEVEL > DEPTH
               IF SK-PART (UP-LEVEL) = LK-CHILD (LX)
                   MOVE "Y" TO CYCLE-SW
               END-IF
           END-PERFORM.
           IF CYCLE-SW = "Y"
               DISPLAY "CYCLE: " LK-CHILD (LX)
                   " IS INSIDE ITSELF AT LEVEL "
                   DEPTH
               GO TO EXPLODE-EXIT.
           ADD 1 TO DEPTH.
           IF DEPTH > DEEPEST MOVE DEPTH TO DEEPEST.
           MOVE LK-CHILD (LX) TO SK-PART (DEPTH).
           MULTIPLY SK-QTY (DEPTH - 1) BY LK-QTY (LX)
               GIVING SK-QTY (DEPTH).
           MOVE 0 TO SK-LINK (DEPTH).
           PERFORM FIND-PART.
           ADD SK-QTY (DEPTH) TO PT-NEEDED (PX).
           MOVE SK-QTY (DEPTH) TO QTY-OUT.
           MOVE SPACES TO OUT-TEXT.
           COMPUTE OUT-COL = DEPTH * 2 - 1.
           STRING ". " SK-PART (DEPTH) " " PT-NAME (PX) QTY-OUT
               DELIMITED BY SIZE INTO OUT-TEXT POINTER OUT-COL.
           DISPLAY OUT-TEXT.
           GO TO EXPLODE-NEXT.
       EXPLODE-EXIT.
           EXIT.
       FIND-PART.
           SET PX TO 1.
           SEARCH PART-ENTRY
               AT END DISPLAY "PART MISSING " SK-PART (DEPTH) STOP RUN
               WHEN PT-NUMBER (PX) = SK-PART (DEPTH) CONTINUE
           END-SEARCH.
       SUMMARY-PART.
           DISPLAY "PART           NEEDED        COST".
           PERFORM VARYING PX FROM 1 BY 1 UNTIL PX > PART-MAX
               IF PT-NEEDED (PX) > 0
                   MULTIPLY PT-NEEDED (PX) BY PT-COST (PX)
                       GIVING COST-WORK
                   ADD COST-WORK TO COST-TOTAL
                   MOVE PT-NEEDED (PX) TO QTY-OUT
                   MOVE COST-WORK TO COST-OUT
                   DISPLAY PT-NAME (PX) " " QTY-OUT "  " COST-OUT
               END-IF
           END-PERFORM.
           MOVE COST-TOTAL TO COST-OUT.
           DISPLAY "MATERIAL COST          " COST-OUT.
