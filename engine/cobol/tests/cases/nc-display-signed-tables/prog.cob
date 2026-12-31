       IDENTIFICATION DIVISION.
       PROGRAM-ID. DISPTAB.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  HEADINGS       PIC X(24) VALUE "JAN FEB MAR APR MAY JUN ".
       01  H-TAB REDEFINES HEADINGS.
           05  H          PIC X(4) OCCURS 6 TIMES.
       01  TEMPS.
           05  TP         PIC S9(2)V9 OCCURS 6 TIMES.
       01  M              PIC 9.
       01  BARS           PIC X(30).
       01  LEN            PIC 99.
       PROCEDURE DIVISION.
       SHOW-TEMPS.
           MOVE -3.5 TO TP(1). MOVE -0.4 TO TP(2). MOVE 6 TO TP(3).
           MOVE 12.8 TO TP(4). MOVE 19 TO TP(5). MOVE 24.6 TO TP(6).
           DISPLAY H(1) H(2) H(3) H(4) H(5) H(6) "|".
           DISPLAY TP(1) TP(2) TP(3) TP(4) TP(5) TP(6) "|".
           DISPLAY TP(1), " ", TP(6).
           PERFORM VARYING M FROM 1 BY 1 UNTIL M > 6
               MOVE SPACES TO BARS
               COMPUTE LEN ROUNDED = TP(M) + 4
               IF LEN > 0 MOVE ALL "=" TO BARS(1:LEN) END-IF
               DISPLAY H(M) TP(M) " " BARS(1:LEN + 1) "|"
           END-PERFORM.
           STOP RUN.
