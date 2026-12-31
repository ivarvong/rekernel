       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPWORD.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  TOTAL-A        PIC 9(4) VALUE 10.
       01  TOTAL-B        PIC 9(4) VALUE 20.
       01  COUNTER        PIC 9(4) VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           COPY "addup.cpy" REPLACING XX BY TOTAL-A
               "MSG" BY "SUM A".
           COPY "addup.cpy" REPLACING XX BY TOTAL-B
               "MSG" BY "SUM B" 1 BY 100.
           COPY "addup.cpy" REPLACING XX BY COUNTER ADD BY SUBTRACT
               TO BY FROM.
           COPY "addup.cpy" REPLACING ==1 TO XX== BY ==7 TO COUNTER==
               XX BY COUNTER.
           STOP RUN.
