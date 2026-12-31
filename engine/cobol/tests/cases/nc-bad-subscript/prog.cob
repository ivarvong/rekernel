       IDENTIFICATION DIVISION.
       PROGRAM-ID. BADSUB.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  T.
           05  E       PIC 9(3) OCCURS 5 TIMES.
       01  S           PIC 9(3) VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           ADD E TO S.
           ADD S(1) TO S.
           DISPLAY S.
           STOP RUN.
