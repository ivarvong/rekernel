       IDENTIFICATION DIVISION.
       PROGRAM-ID. CMPALN.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  K3        PIC X(3)  VALUE "ABC".
       01  K5        PIC X(5)  VALUE "ABC".
       01  K5B       PIC X(5)  VALUE "ABC!".
       01  K4        PIC X(4)  VALUE "abc".
       01  GR.
           05  G1    PIC X     VALUE "A".
           05  G2    PIC X(2)  VALUE "BC".
       01  VERDICT   PIC X(8).
       PROCEDURE DIVISION.
       COMPARE-ALL.
           IF K3 = K5 MOVE "EQUAL" TO VERDICT
           ELSE MOVE "DIFFER" TO VERDICT.
           DISPLAY "PADDED         " VERDICT.
           IF K3 < K5B MOVE "LESS" TO VERDICT
           ELSE MOVE "NOT LESS" TO VERDICT.
           DISPLAY "SPACE < !      " VERDICT.
           IF K3 < K4 MOVE "LESS" TO VERDICT
           ELSE MOVE "NOT LESS" TO VERDICT.
           DISPLAY "UPPER < LOWER  " VERDICT.
           IF GR = K5 MOVE "EQUAL" TO VERDICT
           ELSE MOVE "DIFFER" TO VERDICT.
           DISPLAY "GROUP = ITEM   " VERDICT.
           IF "ABC  " = K3 MOVE "EQUAL" TO VERDICT
           ELSE MOVE "DIFFER" TO VERDICT.
           DISPLAY "LITERAL PADDED " VERDICT.
           IF K5 > "ABB99" MOVE "GREATER" TO VERDICT
           ELSE MOVE "NOT GR" TO VERDICT.
           DISPLAY "ABC > ABB99    " VERDICT.
           IF "Z" > "ABCDEF" MOVE "GREATER" TO VERDICT
           ELSE MOVE "NOT GR" TO VERDICT.
           DISPLAY "Z > ABCDEF     " VERDICT.
           IF "10" < "9" MOVE "LESS" TO VERDICT
           ELSE MOVE "NOT LESS" TO VERDICT.
           DISPLAY "10 < 9 AS TEXT " VERDICT.
           MOVE SPACES TO K5.
           IF K5 = SPACES MOVE "EQUAL" TO VERDICT
           ELSE MOVE "DIFFER" TO VERDICT.
           DISPLAY "SPACES         " VERDICT.
           MOVE "ababa" TO K5.
           IF K5 = ALL "ab" MOVE "EQUAL" TO VERDICT
           ELSE MOVE "DIFFER" TO VERDICT.
           DISPLAY "ALL ab         " VERDICT.
           STOP RUN.
