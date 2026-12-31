       IDENTIFICATION DIVISION.
       PROGRAM-ID. INITS.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  REC.
           05  R-NAME       PIC X(5)       VALUE "AAAAA".
           05  R-ALPHA      PIC A(3)       VALUE "BBB".
           05  R-NUM        PIC 9(4)       VALUE 1111.
           05  R-SGN        PIC S9(3)V9    VALUE -22.2.
           05  R-PACK       PIC S9(5) COMP-3 VALUE 333.
           05  R-BIN        PIC S9(4) COMP VALUE 444.
           05  R-EDIT       PIC ZZ9.9      VALUE "  5.5".
           05  R-XED        PIC XX/XX      VALUE "66/66".
           05  FILLER       PIC X(2)       VALUE "77".
           05  R-TAB OCCURS 2 TIMES.
               10  T-X      PIC X          VALUE "8".
               10  T-N      PIC 9          VALUE 9.
       PROCEDURE DIVISION.
       STEPS.
           PERFORM SHOW-REC.
           INITIALIZE R-NAME R-SGN.
           PERFORM SHOW-REC.
           INITIALIZE REC REPLACING NUMERIC DATA BY 7
               ALPHANUMERIC DATA BY "xy".
           PERFORM SHOW-REC.
           INITIALIZE REC REPLACING ALPHABETIC BY "Q"
               NUMERIC-EDITED BY 12.3 ALPHANUMERIC-EDITED BY "MNOP".
           PERFORM SHOW-REC.
           INITIALIZE REC.
           PERFORM SHOW-REC.
           STOP RUN.
       SHOW-REC.
           DISPLAY "[" R-NAME "][" R-ALPHA "][" R-NUM "][" R-SGN "]["
               R-PACK "][" R-BIN "]".
           DISPLAY "  [" R-EDIT "][" R-XED "][" R-TAB(1) "]["
               R-TAB(2) "]".
