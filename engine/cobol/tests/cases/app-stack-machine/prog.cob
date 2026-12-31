       IDENTIFICATION DIVISION.
       PROGRAM-ID. STACKVM.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT CODE-FILE ASSIGN TO "program.asm"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  CODE-FILE.
       01  CODE-LINE               PIC X(40).
       WORKING-STORAGE SECTION.
       01  CODE-EOF                PIC X VALUE "N".
       01  CODE-SIZE               PIC 9(3) COMP VALUE 0.
       01  CODE-TABLE.
           05  INSTRUCTION OCCURS 100 TIMES INDEXED BY IX.
               10  I-OPCODE        PIC X(6).
               10  I-OPERAND       PIC X(10).
               10  I-NUMBER        PIC S9(9) COMP.
       01  LABEL-COUNT             PIC 99 COMP VALUE 0.
       01  LABEL-TABLE.
           05  LABEL-ENTRY OCCURS 20 TIMES INDEXED BY LX.
               10  LABEL-NAME      PIC X(10).
               10  LABEL-PLACE     PIC 9(3) COMP.
       01  WORD-1                  PIC X(10).
       01  WORD-2                  PIC X(10).
       01  STACK-AREA.
           05  STACK-CELL          PIC S9(9) COMP OCCURS 50 TIMES.
       01  SP                      PIC S9(3) COMP.
       01  RETURN-STACK.
           05  RETURN-CELL         PIC 9(3) COMP OCCURS 20 TIMES.
       01  RP                      PIC S9(3) COMP.
       01  MEMORY-AREA.
           05  MEMORY-CELL         PIC S9(9) COMP OCCURS 10 TIMES.
       01  PC                      PIC 9(3) COMP.
       01  STEPS                   PIC 9(6) VALUE 0.
       01  NEEDS                   PIC 9.
       01  RUNNING                 PIC X VALUE "Y".
           88  HALTED              VALUE "N".
       01  TOP-VALUE               PIC S9(9) COMP.
       01  NUM-OUT                 PIC -(9)9.
       01  TRAP-TEXT               PIC X(20) VALUE SPACES.
       01  ENTRY-POINTS            PIC X(30) VALUE
           "MAIN      BADDIV    UNDER     ".
       01  FILLER REDEFINES ENTRY-POINTS.
           05  ENTRY-POINT         PIC X(10) OCCURS 3.
       01  E                       PIC 9.
       PROCEDURE DIVISION.
       MAIN SECTION.
       M-1.
           PERFORM LOAD-PROGRAM.
           PERFORM RESOLVE-LABELS.
           DISPLAY "LOADED " CODE-SIZE " INSTRUCTIONS " LABEL-COUNT
               " LABELS".
           PERFORM VARYING E FROM 1 BY 1 UNTIL E > 3
               PERFORM RUN-FROM
           END-PERFORM.
           STOP RUN.
       LOAD-PROGRAM SECTION.
       L-1.
           OPEN INPUT CODE-FILE.
       L-2.
           READ CODE-FILE AT END GO TO L-9.
           IF CODE-LINE = SPACES OR CODE-LINE (1:1) = ";" GO TO L-2.
           MOVE SPACES TO WORD-1 WORD-2.
           UNSTRING FUNCTION TRIM (CODE-LINE LEADING)
               DELIMITED BY ALL SPACES INTO WORD-1 WORD-2.
           IF CODE-LINE (1:1) NOT = SPACE
               ADD 1 TO LABEL-COUNT
               MOVE WORD-1 TO LABEL-NAME (LABEL-COUNT)
               COMPUTE LABEL-PLACE (LABEL-COUNT) = CODE-SIZE + 1
               GO TO L-2.
           ADD 1 TO CODE-SIZE.
           MOVE WORD-1 TO I-OPCODE (CODE-SIZE).
           MOVE WORD-2 TO I-OPERAND (CODE-SIZE).
           MOVE 0 TO I-NUMBER (CODE-SIZE).
           GO TO L-2.
       L-9.
           CLOSE CODE-FILE.
       RESOLVE-LABELS SECTION.
       R-1.
           PERFORM VARYING IX FROM 1 BY 1 UNTIL IX > CODE-SIZE
               IF I-OPERAND (IX) NOT = SPACES
                   SET LX TO 1
                   SEARCH LABEL-ENTRY
                       AT END
                           COMPUTE I-NUMBER (IX) =
                               FUNCTION NUMVAL (I-OPERAND (IX))
                       WHEN LX NOT > LABEL-COUNT
                           AND LABEL-NAME (LX) = I-OPERAND (IX)
                           MOVE LABEL-PLACE (LX) TO I-NUMBER (IX)
                   END-SEARCH
               END-IF
           END-PERFORM.
       RUN-FROM SECTION.
       RF-1.
           SET LX TO 1.
           SEARCH LABEL-ENTRY
               WHEN LABEL-NAME (LX) = ENTRY-POINT (E)
                   MOVE LABEL-PLACE (LX) TO PC
           END-SEARCH.
           INITIALIZE STACK-AREA MEMORY-AREA.
           MOVE 0 TO SP RP STEPS.
           MOVE SPACES TO TRAP-TEXT.
           MOVE "Y" TO RUNNING.
           PERFORM ONE-STEP UNTIL HALTED.
           DISPLAY ENTRY-POINT (E) " STEPS " STEPS " STACK " SP " "
               TRAP-TEXT.
       ONE-STEP SECTION.
       S-1.
           ADD 1 TO STEPS.
           SET IX TO PC.
           ADD 1 TO PC.
           EVALUATE I-OPCODE (IX)
               WHEN "ADD" WHEN "SUB" WHEN "MUL" WHEN "DIV" WHEN "MOD"
               WHEN "SWAP"
                   MOVE 2 TO NEEDS
               WHEN "PUSH" WHEN "LOAD" WHEN "JUMP" WHEN "CALL"
               WHEN "RET" WHEN "HALT"
                   MOVE 0 TO NEEDS
               WHEN OTHER
                   MOVE 1 TO NEEDS
           END-EVALUATE.
           IF SP < NEEDS
               MOVE "STACK UNDERFLOW" TO TRAP-TEXT
               SET HALTED TO TRUE
               GO TO S-9.
           IF NEEDS > 0 MOVE STACK-CELL (SP) TO TOP-VALUE.
           EVALUATE I-OPCODE (IX)
               WHEN "PUSH"
                   ADD 1 TO SP
                   MOVE I-NUMBER (IX) TO STACK-CELL (SP)
               WHEN "LOAD"
                   ADD 1 TO SP
                   MOVE MEMORY-CELL (I-NUMBER (IX)) TO STACK-CELL (SP)
               WHEN "STORE"
                   MOVE TOP-VALUE TO MEMORY-CELL (I-NUMBER (IX))
                   SUBTRACT 1 FROM SP
               WHEN "ADD"
                   SUBTRACT 1 FROM SP
                   ADD TOP-VALUE TO STACK-CELL (SP)
               WHEN "SUB"
                   SUBTRACT 1 FROM SP
                   SUBTRACT TOP-VALUE FROM STACK-CELL (SP)
               WHEN "MUL"
                   SUBTRACT 1 FROM SP
                   MULTIPLY TOP-VALUE BY STACK-CELL (SP)
               WHEN "DIV"
                   SUBTRACT 1 FROM SP
                   DIVIDE TOP-VALUE INTO STACK-CELL (SP)
                       ON SIZE ERROR
                           MOVE "DIVIDE BY ZERO" TO TRAP-TEXT
                           SET HALTED TO TRUE
                   END-DIVIDE
               WHEN "MOD"
                   SUBTRACT 1 FROM SP
                   COMPUTE STACK-CELL (SP) =
                       FUNCTION MOD (STACK-CELL (SP), TOP-VALUE)
               WHEN "DUP"
                   ADD 1 TO SP
                   MOVE TOP-VALUE TO STACK-CELL (SP)
               WHEN "SWAP"
                   MOVE STACK-CELL (SP - 1) TO STACK-CELL (SP)
                   MOVE TOP-VALUE TO STACK-CELL (SP - 1)
               WHEN "PRINT"
                   MOVE TOP-VALUE TO NUM-OUT
                   DISPLAY "  OUT " NUM-OUT
                   SUBTRACT 1 FROM SP
               WHEN "JUMP"
                   MOVE I-NUMBER (IX) TO PC
               WHEN "JZERO"
                   SUBTRACT 1 FROM SP
                   IF TOP-VALUE = 0 MOVE I-NUMBER (IX) TO PC END-IF
               WHEN "JNEG"
                   SUBTRACT 1 FROM SP
                   IF TOP-VALUE < 0 MOVE I-NUMBER (IX) TO PC END-IF
               WHEN "CALL"
                   ADD 1 TO RP
                   MOVE PC TO RETURN-CELL (RP)
                   MOVE I-NUMBER (IX) TO PC
               WHEN "RET"
                   MOVE RETURN-CELL (RP) TO PC
                   SUBTRACT 1 FROM RP
               WHEN "HALT"
                   SET HALTED TO TRUE
               WHEN OTHER
                   MOVE "BAD OPCODE" TO TRAP-TEXT
                   SET HALTED TO TRUE
           END-EVALUATE.
       S-9.
           EXIT.
