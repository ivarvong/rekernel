       IDENTIFICATION DIVISION.
       PROGRAM-ID. SGNSEP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  G1.
           03  LS     PIC S9(4) SIGN IS LEADING SEPARATE CHARACTER.
       01  X1 REDEFINES G1 PIC X(5).
       01  G2.
           03  TS     PIC S9(4) SIGN TRAILING SEPARATE.
       01  X2 REDEFINES G2 PIC X(5).
       01  G3.
           03  LD     PIC S9(4) SIGN IS LEADING.
       01  X3 REDEFINES G3 PIC X(4).
       01  G4.
           03  TR     PIC S9(4) SIGN IS TRAILING.
       01  X4 REDEFINES G4 PIC X(4).
       PROCEDURE DIVISION.
       P1.
           MOVE 1234 TO LS TS LD TR.
           DISPLAY "POSITIVE".
           PERFORM SHOW-ALL.
           MOVE -1234 TO LS TS LD TR.
           DISPLAY "NEGATIVE".
           PERFORM SHOW-ALL.
           MOVE -10 TO LS.
           MOVE LS TO TS LD TR.
           DISPLAY "VIA LEADING SEPARATE".
           PERFORM SHOW-ALL.
           MOVE "-0077" TO X1.
           MOVE LS TO TR.
           DISPLAY "FROM BYTES " TR " [" X4 "]".
           MOVE "0077-" TO X2.
           ADD 1 TO TS.
           DISPLAY "ADDED ONE  " TS " [" X2 "]".
           ADD 76 TO TS.
           DISPLAY "UP TO ZERO " TS " [" X2 "]".
           DISPLAY "LENGTHS " FUNCTION LENGTH(LS) " "
               FUNCTION LENGTH(TS) " " FUNCTION LENGTH(LD).
           STOP RUN.
       SHOW-ALL.
           DISPLAY "  LS " LS " [" X1 "]".
           DISPLAY "  TS " TS " [" X2 "]".
           DISPLAY "  LD " LD " [" X3 "]".
           DISPLAY "  TR " TR " [" X4 "]".
