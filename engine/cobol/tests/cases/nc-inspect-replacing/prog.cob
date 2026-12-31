       IDENTIFICATION DIVISION.
       PROGRAM-ID. INSPREPL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  ORIGINAL      PIC X(16) VALUE "  AABBAACC-AADD ".
       01  W             PIC X(16).
       PROCEDURE DIVISION.
       P-START.
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING ALL "A" BY "x".
           DISPLAY "ALL        [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING ALL "AA" BY "**".
           DISPLAY "ALL AA     [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING FIRST "A" BY "1".
           DISPLAY "FIRST      [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING LEADING SPACE BY ZERO.
           DISPLAY "LEADING    [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING CHARACTERS BY "#" BEFORE INITIAL "-".
           DISPLAY "CHARACTERS [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING ALL "A" BY "y" AFTER INITIAL "B".
           DISPLAY "AFTER B    [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING ALL "A" BY "B" "B" BY "C" "C" BY "A".
           DISPLAY "ROTATE     [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING ALL "AA" BY "XY" ALL "A" BY "?"
               FIRST "D" BY "d" CHARACTERS BY "." AFTER "-".
           DISPLAY "COMBINED   [" W "]".
           MOVE ORIGINAL TO W.
           INSPECT W REPLACING ALL SPACES BY LOW-VALUES.
           INSPECT W REPLACING ALL LOW-VALUES BY "_".
           DISPLAY "LOW-VALUES [" W "]".
           STOP RUN.
