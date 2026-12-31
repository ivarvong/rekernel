       IDENTIFICATION DIVISION.
       PROGRAM-ID. SORT500.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT BIG ASSIGN "big.srt".
       DATA DIVISION.
       FILE SECTION.
       SD  BIG.
       01  BIG-REC.
           05  BIG-KEY       PIC 9(6).
           05  BIG-SEQ       PIC 9(4).
       WORKING-STORAGE SECTION.
       01  RNG               PIC 9(9) COMP VALUE 4711.
       01  Q                 PIC 9(9) COMP.
       01  I                 PIC 9(4).
       01  LAST-KEY          PIC 9(6) VALUE 0.
       01  GOT               PIC 9(4) VALUE 0.
       01  WRONG             PIC 9(4) VALUE 0.
       01  KEY-SUM           PIC 9(12) VALUE 0.
       01  SEQ-SUM           PIC 9(12) VALUE 0.
       01  FINI              PIC X VALUE "N".
       PROCEDURE DIVISION.
       MAIN SECTION.
           SORT BIG ON ASCENDING KEY BIG-KEY
               WITH DUPLICATES IN ORDER
               INPUT PROCEDURE GEN
               OUTPUT PROCEDURE CHK.
           DISPLAY "GOT     " GOT.
           DISPLAY "WRONG   " WRONG.
           DISPLAY "KEY SUM " KEY-SUM.
           DISPLAY "SEQ SUM " SEQ-SUM.
           STOP RUN.
       GEN SECTION.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 500
               COMPUTE RNG = FUNCTION MOD(RNG * 171 + 11213, 53125)
               MOVE RNG TO BIG-KEY
               MOVE I TO BIG-SEQ
               RELEASE BIG-REC
           END-PERFORM.
       CHK SECTION.
           PERFORM UNTIL FINI = "Y"
               RETURN BIG AT END MOVE "Y" TO FINI
               NOT AT END
                   ADD 1 TO GOT
                   IF BIG-KEY < LAST-KEY ADD 1 TO WRONG END-IF
                   MOVE BIG-KEY TO LAST-KEY
                   ADD BIG-KEY TO KEY-SUM
                   ADD BIG-SEQ TO SEQ-SUM
                   IF FUNCTION MOD(GOT, 50) = 1
                       DISPLAY GOT ": " BIG-REC
                   END-IF
               END-RETURN
           END-PERFORM.
