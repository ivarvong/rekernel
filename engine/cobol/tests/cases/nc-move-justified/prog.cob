       IDENTIFICATION DIVISION.
       PROGRAM-ID. JUSTR.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  JR-6            PIC X(6) JUSTIFIED RIGHT.
       01  JR-3            PIC X(3) JUST.
       01  JA-5            PIC A(5) JUST RIGHT.
       01  SRC             PIC X(5) VALUE "HELLO".
       01  SRC-BLANK       PIC X(5) VALUE "AB".
       01  GRP.
           02  JG          PIC X(4) JUSTIFIED.
           02  FILLER      PIC X VALUE "|".
       PROCEDURE DIVISION.
       MOVES.
           MOVE SRC TO JR-6. DISPLAY "LONGER    [" JR-6 "]".
           MOVE SRC TO JR-3. DISPLAY "SHORTER   [" JR-3 "]".
           MOVE SRC-BLANK TO JR-6. DISPLAY "TRAILING  [" JR-6 "]".
           MOVE SRC-BLANK TO JR-3. DISPLAY "CUT LEFT  [" JR-3 "]".
           MOVE "XY" TO JA-5. DISPLAY "ALPHA     [" JA-5 "]".
           MOVE "Z" TO JG. DISPLAY "IN GROUP  [" GRP "]".
           MOVE "WXYZ1" TO GRP. DISPLAY "GROUP MV  [" GRP "]".
           MOVE SPACES TO JR-6. DISPLAY "SPACES    [" JR-6 "]".
           MOVE ALL "ab" TO JR-3. DISPLAY "ALL       [" JR-3 "]".
           MOVE JR-3 TO JR-6. DISPLAY "JUST TO JUST [" JR-6 "]".
           STOP RUN.
