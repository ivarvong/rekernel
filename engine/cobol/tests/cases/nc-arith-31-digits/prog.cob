       IDENTIFICATION DIVISION.
       PROGRAM-ID. LONGNUM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  L31       PIC S9(31) COMP-3.
       01  D31       PIC S9(31).
       01  D38       PIC 9(38).
       01  L20       PIC S9(20)V9(10).
       01  E31       PIC Z(30)9.
       01  TWO       PIC 9(3) VALUE 2.
       01  HUNDRED   PIC 9(3) VALUE 100.
       01  F20       PIC 9(20) VALUE 99999999999999999999.
       01  F18       PIC 9(18) VALUE 100000000000000001.
       PROCEDURE DIVISION.
       P0.
           MOVE 1234567890123456789012345678901 TO D31.
           DISPLAY "MOVE 31      " D31.
           MOVE D31 TO L31.
           DISPLAY "PACKED       " L31.
           ADD 1 TO L31.
           DISPLAY "PLUS 1       " L31.
           SUBTRACT D31 FROM L31.
           DISPLAY "MINUS SELF   " L31.
           COMPUTE L31 = TWO ** HUNDRED.
           DISPLAY "2 ** 100     " L31.
           MOVE L31 TO E31.
           DISPLAY "EDITED       " E31.
           COMPUTE D38 = F20 * F18.
           DISPLAY "PRODUCT 38   " D38.
           DIVIDE D38 BY 7 GIVING D31.
           DISPLAY "DIVIDED      " D31.
           COMPUTE L20 = 12345678901234567890.5 / 3.
           DISPLAY "FRACTION     " L20.
           MOVE L20 TO D31.
           DISPLAY "TO INTEGER   " D31.
           STOP RUN.
