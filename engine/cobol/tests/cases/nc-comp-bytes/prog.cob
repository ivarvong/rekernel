       IDENTIFICATION DIVISION.
       PROGRAM-ID. BINBYTES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  W-COMP           PIC S9(9) COMP.
       01  W-COMP-X REDEFINES W-COMP.
           05  CB           PIC X OCCURS 4.
       01  W-NAT            PIC S9(9) COMP-5.
       01  W-NAT-X REDEFINES W-NAT.
           05  NB           PIC X OCCURS 4.
       01  W-HALF           PIC S9(4) COMP.
       01  W-HALF-X REDEFINES W-HALF PIC XX.
       01  J                PIC 9.
       01  V                PIC ZZ9.
       PROCEDURE DIVISION.
           MOVE 66051 TO W-COMP W-NAT
           PERFORM SHOW-THEM
           MOVE -2 TO W-COMP W-NAT
           PERFORM SHOW-THEM
           MOVE 305419896 TO W-COMP W-NAT
           PERFORM SHOW-THEM
           MOVE "AB" TO W-HALF-X
           COMPUTE W-COMP = W-HALF
           DISPLAY "AB AS COMP: " W-COMP
           MOVE X"0100" TO W-HALF-X
           DISPLAY "X'0100' AS COMP: " W-HALF
           STOP RUN.
       SHOW-THEM.
           DISPLAY "VALUE " W-COMP
           DISPLAY "  COMP  " WITH NO ADVANCING
           PERFORM VARYING J FROM 1 BY 1 UNTIL J > 4
               COMPUTE V = FUNCTION ORD(CB(J)) - 1
               DISPLAY " " V WITH NO ADVANCING
           END-PERFORM
           DISPLAY " "
           DISPLAY "  COMP-5" WITH NO ADVANCING
           PERFORM VARYING J FROM 1 BY 1 UNTIL J > 4
               COMPUTE V = FUNCTION ORD(NB(J)) - 1
               DISPLAY " " V WITH NO ADVANCING
           END-PERFORM
           DISPLAY " ".
