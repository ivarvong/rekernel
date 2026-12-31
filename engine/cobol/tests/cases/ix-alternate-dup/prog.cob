       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXALT.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT STAFF ASSIGN TO "staff.idx"
               ORGANIZATION IS INDEXED
               ACCESS MODE IS DYNAMIC
               RECORD KEY IS EMP-NO
               ALTERNATE RECORD KEY IS DEPT WITH DUPLICATES
               FILE STATUS IS STF.
       DATA DIVISION.
       FILE SECTION.
       FD  STAFF.
       01  EMP.
           05  EMP-NO          PIC 9(3).
           05  DEPT            PIC X(4).
           05  EMP-NAME        PIC X(6).
       WORKING-STORAGE SECTION.
       01  STF                 PIC XX.
       01  WANTED              PIC X(4).
       PROCEDURE DIVISION.
       LOAD-IT.
           OPEN OUTPUT STAFF
           MOVE "500ACCTMOE" TO EMP   PERFORM PUT
           MOVE "100SHIPLARRY" TO EMP PERFORM PUT
           MOVE "300ACCTCURLY" TO EMP PERFORM PUT
           MOVE "200SHIPSHEMP" TO EMP PERFORM PUT
           MOVE "400ACCTJOE" TO EMP   PERFORM PUT
           CLOSE STAFF
           OPEN INPUT STAFF.
       BY-DEPT.
           MOVE "ACCT" TO WANTED DEPT
           READ STAFF KEY IS DEPT
               INVALID KEY DISPLAY "NONE IN " WANTED
           END-READ
           DISPLAY "FIRST BY DEPT " EMP " " STF
           PERFORM UNTIL DEPT NOT = WANTED OR STF = "10"
               READ STAFF NEXT RECORD
                   AT END DISPLAY "END"
                   NOT AT END DISPLAY "NEXT          " EMP " " STF
               END-READ
           END-PERFORM
           MOVE "NONE" TO DEPT
           READ STAFF KEY IS DEPT
               INVALID KEY DISPLAY "NO DEPT       " DEPT " " STF
           END-READ
           MOVE SPACES TO DEPT
           START STAFF KEY >= DEPT
           DISPLAY "ALL BY DEPT   " STF
           PERFORM SHOW-REST
           MOVE 0 TO EMP-NO
           START STAFF KEY >= EMP-NO
           DISPLAY "ALL BY NUMBER " STF
           PERFORM SHOW-REST
           CLOSE STAFF
           STOP RUN.
       SHOW-REST.
           PERFORM UNTIL STF = "10"
               READ STAFF NEXT NOT AT END DISPLAY "   " EMP END-READ
           END-PERFORM.
       PUT.
           WRITE EMP
           DISPLAY "WRITE " EMP " STATUS " STF.
