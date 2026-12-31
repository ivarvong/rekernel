       IDENTIFICATION DIVISION.
       PROGRAM-ID. CMPNUM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  C-DISP      PIC S9(3)V99    VALUE 12.50.
       01  C-COMP      PIC S9(4)V9 COMP VALUE 12.5.
       01  C-PACK      PIC S9(7)V9(4) COMP-3 VALUE 12.5001.
       01  C-NATIVE    PIC S9(9) COMP-5 VALUE -12.
       01  C-SEP       PIC S9(3) SIGN TRAILING SEPARATE VALUE -12.
       01  C-ZERO      PIC S9 VALUE 0.
       01  N           PIC 99 VALUE 0.
       01  C           PIC X.
       PROCEDURE DIVISION.
       START-PARA.
           IF C-DISP = C-COMP     MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-DISP < C-PACK     MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-COMP > C-PACK     MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-NATIVE = C-SEP    MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-SEP < C-DISP      MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-DISP = 12.5       MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-DISP = 0012.5000  MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-ZERO = -0         MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-SEP + 24.5 = C-DISP MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF C-DISP * 2 > C-PACK * 2 - 0.0002
               MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           IF 1 / 3 < 0.3333333334 MOVE "T" TO C ELSE MOVE "F" TO C
           END-IF
           PERFORM TELL
           STOP RUN.
       TELL.
           ADD 1 TO N
           DISPLAY "TEST " N " " C.
