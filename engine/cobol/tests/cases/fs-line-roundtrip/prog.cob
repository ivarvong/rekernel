       IDENTIFICATION DIVISION.
       PROGRAM-ID. LINERT.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT NOTES ASSIGN TO "notes.txt"
               ORGANIZATION IS LINE SEQUENTIAL
               FILE STATUS IS NOTES-ST.
       DATA DIVISION.
       FILE SECTION.
       FD  NOTES.
       01  NOTES-REC            PIC X(30).
       WORKING-STORAGE SECTION.
       01  NOTES-ST             PIC XX.
       01  EOF-SW               PIC X VALUE "N".
           88  EOF              VALUE "Y".
       01  LINE-CNT             PIC 99 VALUE 0.
       PROCEDURE DIVISION.
       MAIN-PARA.
           OPEN OUTPUT NOTES
           DISPLAY "OPEN OUTPUT [" NOTES-ST "]"
           MOVE "first line" TO NOTES-REC
           WRITE NOTES-REC
           DISPLAY "WRITE 1 [" NOTES-ST "]"
           MOVE "  indented by two" TO NOTES-REC
           WRITE NOTES-REC
           MOVE SPACES TO NOTES-REC
           WRITE NOTES-REC
           MOVE "123456789012345678901234567890" TO NOTES-REC
           WRITE NOTES-REC
           CLOSE NOTES
           DISPLAY "CLOSE [" NOTES-ST "]"
           OPEN INPUT NOTES
           DISPLAY "OPEN INPUT [" NOTES-ST "]"
           PERFORM UNTIL EOF
               READ NOTES
                   AT END SET EOF TO TRUE
                   NOT AT END
                       ADD 1 TO LINE-CNT
                       DISPLAY LINE-CNT " <" NOTES-REC ">"
               END-READ
           END-PERFORM
           DISPLAY "AT END [" NOTES-ST "]"
           CLOSE NOTES
           DISPLAY "LINES " LINE-CNT
           STOP RUN.
