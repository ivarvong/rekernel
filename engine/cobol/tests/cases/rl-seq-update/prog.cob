       IDENTIFICATION DIVISION.
       PROGRAM-ID. RELUPD.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT TASKS ASSIGN "tasks.rel"
               ORGANIZATION RELATIVE
               ACCESS SEQUENTIAL
               RELATIVE KEY T-KEY
               FILE STATUS T-STAT.
       DATA DIVISION.
       FILE SECTION.
       FD  TASKS.
       01  TASK.
           05  T-NAME       PIC X(6).
           05  T-DONE       PIC X.
       WORKING-STORAGE SECTION.
       01  T-KEY            PIC 99.
       01  T-STAT           PIC XX.
       01  C                PIC 9.
       PROCEDURE DIVISION.
       LOAD-TASKS.
           OPEN OUTPUT TASKS
           PERFORM VARYING C FROM 1 BY 1 UNTIL C > 6
               MOVE SPACES TO TASK
               STRING "TASK" C DELIMITED SIZE INTO T-NAME
               IF C = 2 OR 4 OR 5 MOVE "Y" TO T-DONE
                   ELSE MOVE "N" TO T-DONE END-IF
               WRITE TASK
           END-PERFORM
           CLOSE TASKS.
       SWEEP.
           OPEN I-O TASKS
           PERFORM UNTIL T-STAT = "10"
               READ TASKS
                   NOT AT END
                       IF T-DONE = "Y"
                           DELETE TASKS RECORD
                           DISPLAY "DELETED " T-KEY " " T-STAT
                       ELSE
                           IF T-KEY = 3
                               MOVE "THIRD" TO T-NAME
                               REWRITE TASK
                               DISPLAY "CHANGED " T-KEY " " T-STAT
                           END-IF
                       END-IF
               END-READ
           END-PERFORM
           DELETE TASKS
           DISPLAY "DELETE AFTER END " T-STAT
           CLOSE TASKS.
       LISTING.
           OPEN INPUT TASKS
           MOVE "00" TO T-STAT
           PERFORM UNTIL T-STAT NOT = "00"
               READ TASKS NOT AT END DISPLAY T-KEY " " TASK END-READ
           END-PERFORM
           CLOSE TASKS
           STOP RUN.
