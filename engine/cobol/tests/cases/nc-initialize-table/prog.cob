       IDENTIFICATION DIVISION.
       PROGRAM-ID. INITTAB.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  STATS.
           05  TITLE-X         PIC X(5) VALUE "STATS".
           05  BY-MONTH OCCURS 3 TIMES.
               10  M-COUNT     PIC 9(3) COMP-3.
               10  M-NAME      PIC X(3).
               10  M-WEEK      PIC S9(2) OCCURS 2 TIMES.
           05  RAW-DATE        PIC X(4) VALUE "1231".
           05  NUM-DATE REDEFINES RAW-DATE PIC 9(4).
       01  M                   PIC 9.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING M FROM 1 BY 1 UNTIL M > 3
               MOVE M TO M-COUNT(M)
               MOVE ALL "x" TO M-NAME(M)
               COMPUTE M-WEEK(M 1) = M * -1
               COMPUTE M-WEEK(M 2) = M * 11
           END-PERFORM.
           PERFORM SHOW-ALL.
           INITIALIZE BY-MONTH(2).
           PERFORM SHOW-ALL.
           INITIALIZE STATS REPLACING NUMERIC DATA BY 5.
           PERFORM SHOW-ALL.
           INITIALIZE STATS.
           PERFORM SHOW-ALL.
           STOP RUN.
       SHOW-ALL.
           DISPLAY "[" TITLE-X "] [" RAW-DATE "]".
           PERFORM VARYING M FROM 1 BY 1 UNTIL M > 3
               DISPLAY "  " M-COUNT(M) " [" M-NAME(M) "] " M-WEEK(M 1)
                   " " M-WEEK(M 2)
           END-PERFORM.
