       IDENTIFICATION DIVISION.
       PROGRAM-ID. LIBRARY-DESK.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT BOOK-FILE ASSIGN TO "books.idx"
               ORGANIZATION INDEXED ACCESS RANDOM
               RECORD KEY BOOK-CODE
               FILE STATUS BOOK-STATUS.
           SELECT DESK-LOG ASSIGN TO "desk.txt"
               ORGANIZATION LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  BOOK-FILE.
       01  BOOK-REC.
           05  BOOK-CODE           PIC X(4).
           05  BOOK-TITLE          PIC X(22).
           05  BOOK-KIND           PIC X.
               88  REFERENCE-BOOK  VALUE "R".
               88  SHORT-LOAN      VALUE "S".
               88  NORMAL-LOAN     VALUE "N".
           05  BOOK-BORROWER       PIC X(6).
           05  BOOK-DUE            PIC 9(7).
           05  BOOK-TIMES          PIC 9(3).
       FD  DESK-LOG.
       01  LOG-REC.
           05  LOG-ACTION          PIC X.
           05  LOG-DATE            PIC 9(8).
           05  LOG-BOOK            PIC X(4).
           05  LOG-PERSON          PIC X(6).
       WORKING-STORAGE SECTION.
       01  BOOK-STATUS             PIC XX.
       01  WS-END                  PIC X VALUE "N".
       01  BOOK-LIST.
           05  FILLER PIC X(27) VALUE "B001WAR AND PEACE         N".
           05  FILLER PIC X(27) VALUE "B002ATLAS OF THE WORLD    R".
           05  FILLER PIC X(27) VALUE "B003ORGANIC CHEMISTRY     S".
           05  FILLER PIC X(27) VALUE "B004THE SMALL GARDEN      N".
       01  FILLER REDEFINES BOOK-LIST.
           05  BOOK-ITEM           PIC X(27) OCCURS 4.
       01  I                       PIC 9.
       01  TODAY-NO                PIC 9(7).
       01  DAYS-LATE               PIC S9(5).
       01  FINE                    PIC S9(3)V99.
       01  FINE-TOTAL              PIC S9(5)V99 VALUE 0.
       01  FINE-OUT                PIC ZZ9.99.
       01  DUE-DATE                PIC 9(8).
       01  DUE-EDIT                PIC 9999/99/99.
       01  ANSWER                  PIC X(40).
       01  LOANS-OF                PIC 9.
       PROCEDURE DIVISION.
       MAIN SECTION.
       BEGIN.
           OPEN OUTPUT BOOK-FILE.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 4
               INITIALIZE BOOK-REC
               MOVE BOOK-ITEM (I) TO BOOK-REC (1:27)
               WRITE BOOK-REC
           END-PERFORM.
           CLOSE BOOK-FILE.
           OPEN I-O BOOK-FILE INPUT DESK-LOG.
           PERFORM UNTIL WS-END = "Y"
               READ DESK-LOG
                   AT END MOVE "Y" TO WS-END
                   NOT AT END PERFORM ONE-ACTION
               END-READ
           END-PERFORM.
           CLOSE DESK-LOG.
           MOVE FINE-TOTAL TO FINE-OUT.
           DISPLAY "FINES " FINE-OUT.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 4
               MOVE BOOK-ITEM (I) (1:4) TO BOOK-CODE
               READ BOOK-FILE
               DISPLAY BOOK-CODE " " BOOK-TITLE BOOK-TIMES
                   " LOANS, NOW "
                   BOOK-BORROWER
           END-PERFORM.
           CLOSE BOOK-FILE.
           STOP RUN.
       ONE-ACTION SECTION.
       OA-1.
           COMPUTE TODAY-NO = FUNCTION INTEGER-OF-DATE (LOG-DATE).
           MOVE LOG-BOOK TO BOOK-CODE.
           MOVE SPACES TO ANSWER.
           READ BOOK-FILE
               INVALID KEY
                   MOVE "NO SUCH BOOK" TO ANSWER
               NOT INVALID KEY
                   EVALUATE LOG-ACTION
                       WHEN "O" PERFORM LEND-BOOK
                       WHEN "I" PERFORM TAKE-BACK
                       WHEN "X" PERFORM EXTEND-LOAN
                   END-EVALUATE
           END-READ.
           DISPLAY LOG-DATE " " LOG-ACTION " " LOG-BOOK " " LOG-PERSON
               " " ANSWER.
       LEND-BOOK SECTION.
       LB-1.
           IF REFERENCE-BOOK
               MOVE "REFERENCE ONLY" TO ANSWER
               GO TO LB-EXIT.
           IF BOOK-BORROWER NOT = SPACES
               STRING "OUT WITH " BOOK-BORROWER DELIMITED BY SIZE
                   INTO ANSWER
               GO TO LB-EXIT.
           MOVE LOG-PERSON TO BOOK-BORROWER.
           IF SHORT-LOAN
               ADD 3 TODAY-NO GIVING BOOK-DUE
           ELSE
               ADD 21 TODAY-NO GIVING BOOK-DUE.
           ADD 1 TO BOOK-TIMES.
           REWRITE BOOK-REC.
           PERFORM SAY-DUE.
       LB-EXIT.
           EXIT.
       SAY-DUE SECTION.
       SD-1.
           MOVE FUNCTION DATE-OF-INTEGER (BOOK-DUE) TO DUE-DATE.
           MOVE DUE-DATE TO DUE-EDIT.
           STRING "DUE " DUE-EDIT DELIMITED BY SIZE INTO ANSWER.
       TAKE-BACK SECTION.
       TB-1.
           IF BOOK-BORROWER = SPACES
               MOVE "WAS NOT OUT" TO ANSWER
               GO TO TB-EXIT.
           COMPUTE DAYS-LATE = TODAY-NO - BOOK-DUE.
           MOVE "THANK YOU" TO ANSWER.
           IF DAYS-LATE > 0
               IF SHORT-LOAN
                   MULTIPLY DAYS-LATE BY 1.00 GIVING FINE
               ELSE
                   MULTIPLY DAYS-LATE BY .15 GIVING FINE
               END-IF
               IF FINE > 20 MOVE 20 TO FINE END-IF
               ADD FINE TO FINE-TOTAL
               MOVE FINE TO FINE-OUT
               STRING "FINE " FINE-OUT " FOR " BOOK-BORROWER
                   DELIMITED BY SIZE INTO ANSWER.
           MOVE SPACES TO BOOK-BORROWER.
           MOVE ZERO TO BOOK-DUE.
           REWRITE BOOK-REC.
       TB-EXIT.
           EXIT.
       EXTEND-LOAN SECTION.
       EL-1.
           IF BOOK-BORROWER NOT = LOG-PERSON
               MOVE "NOT YOUR LOAN" TO ANSWER
           ELSE
               IF TODAY-NO > BOOK-DUE OR SHORT-LOAN
                   MOVE "CANNOT EXTEND" TO ANSWER
               ELSE
                   ADD 14 TO BOOK-DUE
                   REWRITE BOOK-REC
                   PERFORM SAY-DUE.
