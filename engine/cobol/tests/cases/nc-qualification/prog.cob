       IDENTIFICATION DIVISION.
       PROGRAM-ID. QUALIFY.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  OLD-MASTER.
           05  ADDRESS-X.
               10  CITY        PIC X(8) VALUE "ALBANY".
               10  ZIP         PIC 9(5) VALUE 12207.
           05  BILLING.
               10  CITY        PIC X(8) VALUE "BUFFALO".
               10  ZIP         PIC 9(5) VALUE 14201.
           05  VISITS          PIC 99 OCCURS 3 TIMES VALUE 4.
       01  NEW-MASTER.
           05  ADDRESS-X.
               10  CITY        PIC X(8) VALUE SPACES.
               10  ZIP         PIC 9(5) VALUE 0.
           05  VISITS          PIC 99 OCCURS 3 TIMES VALUE 0.
       01  I                   PIC 9 VALUE 2.
       PROCEDURE DIVISION.
       Q-PARA.
           MOVE CITY OF ADDRESS-X OF OLD-MASTER
             TO CITY OF NEW-MASTER.
           MOVE ZIP IN BILLING TO ZIP IN ADDRESS-X IN NEW-MASTER.
           DISPLAY "NEW CITY " CITY IN NEW-MASTER.
           DISPLAY "NEW ZIP  " ZIP OF NEW-MASTER.
           DISPLAY "BILLING  " CITY OF BILLING " " ZIP OF BILLING
               OF OLD-MASTER.
           ADD 5 VISITS OF OLD-MASTER(I) TO VISITS OF NEW-MASTER(I + 1).
           DISPLAY "VISITS   " VISITS OF NEW-MASTER(3) " "
               VISITS IN NEW-MASTER(2).
           MOVE ADDRESS-X OF NEW-MASTER TO ADDRESS-X OF OLD-MASTER.
           DISPLAY "OLD      " ADDRESS-X OF OLD-MASTER.
           DISPLAY "PART     " CITY OF BILLING (2:3).
           STOP RUN.
