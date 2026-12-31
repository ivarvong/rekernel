       IDENTIFICATION DIVISION.
       PROGRAM-ID. GRPRAW.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PLAIN-TXT          PIC X(12) VALUE "0012 7ABCDEF".
       01  TARGET-REC.
           05  TR-J           PIC X(4) JUSTIFIED RIGHT.
           05  TR-E           PIC ZZ9.
           05  TR-N           PIC 9(3).
           05  TR-L           PIC X(2).
       01  SOURCE-REC.
           05  SR-A           PIC X(2) VALUE "Q".
           05  SR-B           PIC 9(2) VALUE 5.
       PROCEDURE DIVISION.
       RAW-MOVES.
           MOVE PLAIN-TXT TO TARGET-REC.
           DISPLAY "J[" TR-J "] E[" TR-E "] L[" TR-L "]".
           MOVE SOURCE-REC TO TARGET-REC.
           DISPLAY "GROUP    [" TARGET-REC "]".
           MOVE SOURCE-REC TO TR-J.
           DISPLAY "TO ITEM  [" TARGET-REC "]".
           MOVE SR-B TO TR-E TR-N.
           DISPLAY "BY PARTS [" TARGET-REC "]".
           MOVE TR-E TO SR-B.
           DISPLAY "BACK     [" SOURCE-REC "]".
           MOVE SPACES TO TARGET-REC.
           MOVE SR-B TO TR-J.
           DISPLAY "SPACES   [" TARGET-REC "]".
           MOVE ZEROS TO TARGET-REC.
           DISPLAY "ZEROS    [" TARGET-REC "] " TR-N.
           STOP RUN.
