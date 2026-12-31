       IDENTIFICATION DIVISION.
       PROGRAM-ID. RENTROLL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  TENANTS.
           05  FILLER PIC X(20) VALUE "1A ABRAMS     095000".
           05  FILLER PIC X(20) VALUE "1B BOWEN      087550".
           05  FILLER PIC X(20) VALUE "2A CHO        110000".
       01  FILLER REDEFINES TENANTS.
           05  TENANT OCCURS 3 INDEXED BY TX.
               10  T-FLAT          PIC X(3).
               10  T-NAME          PIC X(11).
               10  T-RENT          PIC 9(4)V99.
       01  RENT-SUM                PIC 9(6)V99 VALUE 0.
       01  RENT-LINE.
           05  R-FLAT              PIC X(4).
           05  R-NAME              PIC X(12).
           05  R-RENT              PIC Z,ZZ9.99.
       01  SUM-LINE.
           05  FILLER              PIC X(14) VALUE "TOTAL RENT".
           05  S-RENT              PIC ZZ9.999.99.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM VARYING TX FROM 1 BY 1 UNTIL TX > 3
               MOVE T-FLAT (TX) TO R-FLAT
               MOVE T-NAME (TX) TO R-NAME
               MOVE T-RENT (TX) TO R-RENT
               ADD T-RENT (TX) TO RENT-SUM
               DISPLAY RENT-LINE
           END-PERFORM.
           MOVE RENT-SUM TO S-RENT.
           DISPLAY SUM-LINE.
           STOP RUN.
