       IDENTIFICATION DIVISION.
       PROGRAM-ID. SCALES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  S-V4       PIC S9V9(4)        VALUE -3.1416.
       01  S-V1       PIC S9(4)V9.
       01  S-V6       PIC S9(2)V9(6) COMP-3.
       01  S-B3       PIC S9(3)V9(3) COMP.
       01  S-F        PIC SV9(3).
       01  S-I        PIC S9(3) COMP-5.
       01  S-L        PIC S9V9(2) SIGN LEADING SEPARATE.
       PROCEDURE DIVISION.
       CHAIN-MOVES.
           MOVE S-V4 TO S-V1 S-V6 S-B3 S-F S-I S-L.
           PERFORM SHOW-SIX.
           MOVE S-V6 TO S-B3. MOVE S-B3 TO S-F. MOVE S-F TO S-V1.
           MOVE S-V1 TO S-L. MOVE S-L TO S-I.
           PERFORM SHOW-SIX.
           MOVE 98.7654321 TO S-V1 S-V6 S-B3 S-F S-I S-L.
           PERFORM SHOW-SIX.
           MOVE 1234 TO S-V1 S-V6 S-B3 S-F S-I S-L.
           PERFORM SHOW-SIX.
           STOP RUN.
       SHOW-SIX.
           DISPLAY S-V1 " " S-V6 " " S-B3 " " S-F " " S-I " " S-L.
