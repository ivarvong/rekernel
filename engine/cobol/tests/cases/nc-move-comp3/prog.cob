       IDENTIFICATION DIVISION.
       PROGRAM-ID. PACKED.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PK-A       PIC S9(5)V99 COMP-3.
       01  PK-B       PIC S9(4) COMP-3.
       01  PK-C       PIC 9(3) COMP-3.
       01  PK-D       PIC S9(15)V9(3) COMP-3.
       01  DS-A       PIC S9(7)V99.
       01  DS-B       PIC 9(2).
       01  ED-A       PIC ZZZ,ZZ9.99-.
       PROCEDURE DIVISION.
       0000-MAIN.
           MOVE -12345.678 TO PK-A
           DISPLAY "PK-A NEG       " PK-A
           MOVE PK-A TO DS-A
           DISPLAY "TO DISPLAY     " DS-A
           MOVE PK-A TO ED-A
           DISPLAY "TO EDITED      " ED-A
           MOVE PK-A TO PK-B
           DISPLAY "TO S9(4)       " PK-B
           MOVE PK-B TO PK-C
           DISPLAY "TO 9(3)        " PK-C
           MOVE PK-C TO DS-B
           DISPLAY "TO 9(2)        " DS-B
           MOVE 123456789012345.678 TO PK-D
           DISPLAY "18 DIGITS      " PK-D
           MOVE PK-D TO PK-A
           DISPLAY "18 TO 7 DIGITS " PK-A
           MULTIPLY -1 BY PK-D
           DISPLAY "NEGATED        " PK-D
           MOVE "00321" TO PK-B
           DISPLAY "FROM LITERAL   " PK-B
           MOVE ZEROS TO PK-A PK-B PK-C
           DISPLAY "ZEROS          " PK-A " " PK-B " " PK-C
           MOVE DS-A TO PK-D
           DISPLAY "BACK AGAIN     " PK-D
           STOP RUN.
