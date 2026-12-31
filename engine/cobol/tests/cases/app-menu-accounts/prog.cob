       IDENTIFICATION DIVISION.
       PROGRAM-ID. TELLER.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WS-CHOICE               PIC X.
       01  WS-INPUT                PIC X(20).
       01  WS-ACCOUNT-IN           PIC X(4).
       01  WS-ACCOUNT              PIC 9(4).
       01  WS-AMOUNT               PIC S9(7)V99.
       01  WS-FLAG                 PIC X VALUE "Y".
           88  KEEP-GOING          VALUE "Y".
           88  FINISHED            VALUE "N".
       01  WS-TESTVAL              PIC S9(4) COMP.
       01  ACCOUNT-TABLE.
           05  ACC-USED            PIC 9(2) VALUE 3.
           05  ACC-DATA.
               10  FILLER PIC X(24) VALUE "1001J SMITH     00015000".
               10  FILLER PIC X(24) VALUE "1002R PATEL     01250050".
               10  FILLER PIC X(24) VALUE "1003L ZHANG     00000000".
               10  FILLER PIC X(48) VALUE SPACES.
           05  ACC-ENTRY REDEFINES ACC-DATA OCCURS 5 INDEXED BY AX.
               10  ACC-NO          PIC 9(4).
               10  ACC-NAME        PIC X(12).
               10  ACC-BAL         PIC S9(6)V99.
       01  WS-BAL-OUT              PIC $$$$,$$9.99CR.
       01  WS-FOUND                PIC X.
       PROCEDURE DIVISION.
       0000-MAINLINE.
           PERFORM UNTIL FINISHED
               PERFORM 1000-SHOW-MENU
               MOVE "Q" TO WS-CHOICE
               ACCEPT WS-CHOICE
               DISPLAY WS-CHOICE
               EVALUATE WS-CHOICE
                   WHEN "1" PERFORM 2000-BALANCE
                   WHEN "2" PERFORM 3000-DEPOSIT
                   WHEN "3" PERFORM 4000-WITHDRAW
                   WHEN "4" PERFORM 5000-NEW-ACCOUNT
                   WHEN "5" PERFORM 6000-LIST-ALL
                   WHEN "q"
                   WHEN "Q" SET FINISHED TO TRUE
                   WHEN OTHER DISPLAY "PLEASE ENTER 1-5 OR Q"
               END-EVALUATE
           END-PERFORM.
           DISPLAY "GOODBYE".
           STOP RUN.
       1000-SHOW-MENU.
           DISPLAY " ".
           DISPLAY
               "1 BALANCE  2 DEPOSIT  3 WITHDRAW  4 NEW  5 LIST  Q QUIT".
           DISPLAY "CHOICE: " WITH NO ADVANCING.
       2000-BALANCE.
           PERFORM 7000-ASK-ACCOUNT.
           IF WS-FOUND = "Y" PERFORM 8000-SHOW-BALANCE.
       3000-DEPOSIT.
           PERFORM 7000-ASK-ACCOUNT.
           IF WS-FOUND = "Y"
               PERFORM 7500-ASK-AMOUNT
               IF WS-AMOUNT > 0
                   ADD WS-AMOUNT TO ACC-BAL (AX)
                       ON SIZE ERROR DISPLAY "THAT IS TOO MUCH MONEY"
                   END-ADD
                   PERFORM 8000-SHOW-BALANCE
               END-IF
           END-IF.
       4000-WITHDRAW.
           PERFORM 7000-ASK-ACCOUNT.
           IF WS-FOUND = "Y"
               PERFORM 7500-ASK-AMOUNT
               IF WS-AMOUNT > ACC-BAL (AX) + 50.00
                   DISPLAY "INSUFFICIENT FUNDS"
               ELSE
                   SUBTRACT WS-AMOUNT FROM ACC-BAL (AX)
                   PERFORM 8000-SHOW-BALANCE
               END-IF
           END-IF.
       5000-NEW-ACCOUNT.
           IF ACC-USED = 5
               DISPLAY "NO ROOM"
           ELSE
               DISPLAY "NAME: " WITH NO ADVANCING
               MOVE SPACES TO WS-INPUT
               ACCEPT WS-INPUT
               DISPLAY WS-INPUT
               ADD 1 TO ACC-USED
               SET AX TO ACC-USED
               COMPUTE ACC-NO (AX) = 1000 + ACC-USED
               MOVE FUNCTION UPPER-CASE (WS-INPUT) TO ACC-NAME (AX)
               MOVE 0 TO ACC-BAL (AX)
               DISPLAY "ACCOUNT " ACC-NO (AX) " OPENED"
           END-IF.
       6000-LIST-ALL.
           PERFORM VARYING AX FROM 1 BY 1 UNTIL AX > ACC-USED
               MOVE ACC-BAL (AX) TO WS-BAL-OUT
               DISPLAY ACC-NO (AX) " " ACC-NAME (AX) " " WS-BAL-OUT
           END-PERFORM.
       7000-ASK-ACCOUNT.
           MOVE "N" TO WS-FOUND.
           DISPLAY "ACCOUNT: " WITH NO ADVANCING.
           MOVE SPACES TO WS-ACCOUNT-IN.
           ACCEPT WS-ACCOUNT-IN.
           DISPLAY WS-ACCOUNT-IN.
           IF WS-ACCOUNT-IN NOT NUMERIC
               DISPLAY "FOUR DIGITS PLEASE"
           ELSE
               MOVE WS-ACCOUNT-IN TO WS-ACCOUNT
               SET AX TO 1
               SEARCH ACC-ENTRY
                   AT END DISPLAY "NO ACCOUNT " WS-ACCOUNT
                   WHEN AX > ACC-USED DISPLAY "NO ACCOUNT " WS-ACCOUNT
                   WHEN ACC-NO (AX) = WS-ACCOUNT MOVE "Y" TO WS-FOUND
               END-SEARCH
           END-IF.
       7500-ASK-AMOUNT.
           DISPLAY "AMOUNT: " WITH NO ADVANCING.
           MOVE SPACES TO WS-INPUT.
           ACCEPT WS-INPUT.
           DISPLAY WS-INPUT.
           COMPUTE WS-TESTVAL = FUNCTION TEST-NUMVAL (WS-INPUT).
           IF WS-TESTVAL = 0
               COMPUTE WS-AMOUNT = FUNCTION NUMVAL (WS-INPUT)
           ELSE
               DISPLAY "NOT A NUMBER"
               MOVE 0 TO WS-AMOUNT
           END-IF.
       8000-SHOW-BALANCE.
           MOVE ACC-BAL (AX) TO WS-BAL-OUT.
           DISPLAY ACC-NAME (AX) WS-BAL-OUT.
