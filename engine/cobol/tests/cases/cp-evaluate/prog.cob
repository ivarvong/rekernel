       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPEVAL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  MONTH-NO      PIC 99.
       01  MONTH-DAYS    PIC 99.
       01  YEAR-NO       PIC 9(4) VALUE 2024.
       01  DAY-SUM       PIC 9(3) VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM ONE-YEAR.
           MOVE 2023 TO YEAR-NO.
           PERFORM ONE-YEAR.
           STOP RUN.
       ONE-YEAR.
           MOVE 0 TO DAY-SUM.
           PERFORM VARYING MONTH-NO FROM 1 BY 1 UNTIL MONTH-NO > 13
               EVALUATE MONTH-NO
                   COPY "months.cpy" REPLACING ==ANS== BY ==MONTH-DAYS==
                       ==YR== BY ==YEAR-NO==.
                   WHEN OTHER DISPLAY "NO MONTH " MONTH-NO
                       MOVE 0 TO MONTH-DAYS
               END-EVALUATE
               ADD MONTH-DAYS TO DAY-SUM
               DISPLAY MONTH-DAYS " " WITH NO ADVANCING
           END-PERFORM.
           DISPLAY "= " DAY-SUM.
