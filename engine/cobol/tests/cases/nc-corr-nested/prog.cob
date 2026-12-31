       IDENTIFICATION DIVISION.
       PROGRAM-ID. CORRNEST.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  IN-PERSON.
           05  FULL-NAME.
               10  FIRST-N      PIC X(6) VALUE "EDSGER".
               10  LAST-N       PIC X(8) VALUE "DIJKSTRA".
           05  BORN.
               10  YEAR-N       PIC 9(4) VALUE 1930.
               10  MONTH-N      PIC 99   VALUE 5.
           05  SALARY           PIC 9(6)V99 VALUE 1234.5.
           05  PHONES           PIC X(4) OCCURS 2 VALUE "TELE".
           05  REMARK           PIC X(5) VALUE "NOTE1".
       01  OUT-PERSON.
           05  SALARY           PIC ZZZ,ZZ9.99.
           05  FILLER           PIC X VALUE "|".
           05  BORN.
               10  MONTH-N      PIC Z9.
               10  FILLER       PIC X VALUE "/".
               10  YEAR-N       PIC 9(4).
           05  FILLER           PIC X VALUE "|".
           05  FULL-NAME        PIC X(16).
           05  PHONES           PIC X(4) OCCURS 2 VALUE "----".
           05  REMARKS          PIC X(5) VALUE "KEPT.".
       PROCEDURE DIVISION.
       MAIN.
           MOVE CORRESPONDING IN-PERSON TO OUT-PERSON.
           DISPLAY "[" OUT-PERSON "]".
           MOVE 6 TO MONTH-N OF BORN OF IN-PERSON.
           MOVE CORR BORN OF IN-PERSON TO BORN OF OUT-PERSON.
           DISPLAY "[" OUT-PERSON "]".
           MOVE BORN OF IN-PERSON TO BORN OF OUT-PERSON.
           DISPLAY "[" BORN OF OUT-PERSON "]".
           STOP RUN.
