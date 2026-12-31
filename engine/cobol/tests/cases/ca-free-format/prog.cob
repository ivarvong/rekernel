>>SOURCE FORMAT FREE
IDENTIFICATION DIVISION.
PROGRAM-ID. stack-demo.
DATA DIVISION.
WORKING-STORAGE SECTION.
01 the-stack GLOBAL.
   02 depth PIC 99 VALUE 0.
   02 cell PIC S9(5) OCCURS 20 TIMES.
01 expr PIC X(30) VALUE "3 4 + 5 * 2 - 7 7 * +".
01 tok PIC X(5).
01 pos PIC 99 VALUE 1.
01 a PIC S9(5).
01 b PIC S9(5).
01 shown PIC -(5)9.
PROCEDURE DIVISION.
main-para.
    PERFORM UNTIL pos > 30
        UNSTRING expr DELIMITED BY ALL SPACES INTO tok WITH POINTER pos
        EVALUATE tok
            WHEN SPACES CONTINUE
            WHEN "+" CALL "pop" USING b CALL "pop" USING a ADD b TO a CALL "push" USING a
            WHEN "-" CALL "pop" USING b CALL "pop" USING a SUBTRACT b FROM a CALL "push" USING a
            WHEN "*" CALL "pop" USING b CALL "pop" USING a MULTIPLY b BY a CALL "push" USING a
            WHEN OTHER COMPUTE a = FUNCTION NUMVAL(tok) CALL "push" USING a
        END-EVALUATE
        IF tok NOT = SPACES
            MOVE cell(depth) TO shown
            DISPLAY tok " depth " depth " top" shown  *> trace
        END-IF
    END-PERFORM
    STOP RUN.

PROGRAM-ID. push.
DATA DIVISION.
LINKAGE SECTION.
01 v PIC S9(5).
PROCEDURE DIVISION USING v.
    ADD 1 TO depth
    MOVE v TO cell(depth).
END PROGRAM push.

PROGRAM-ID. pop.
DATA DIVISION.
LINKAGE SECTION.
01 v PIC S9(5).
PROCEDURE DIVISION USING v.
    MOVE cell(depth) TO v
    SUBTRACT 1 FROM depth.
END PROGRAM pop.
END PROGRAM stack-demo.
