       IDENTIFICATION DIVISION.
       PROGRAM-ID. ACMENU.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  CHOICE           PIC X.
       01  CHOICE-N REDEFINES CHOICE PIC 9.
       01  BALANCE          PIC S9(5) VALUE 100.
       01  AMOUNT           PIC 9(5).
       01  B-SHOW           PIC -(5)9.
       PROCEDURE DIVISION.
       0100-MENU.
           DISPLAY "1 DEPOSIT 2 WITHDRAW 3 SHOW 9 QUIT".
           ACCEPT CHOICE.
           IF CHOICE = "9" GO TO 0900-QUIT.
           IF CHOICE NOT NUMERIC
               DISPLAY "NOT A NUMBER: " CHOICE
               GO TO 0100-MENU.
           GO TO 0200-DEPOSIT 0300-WITHDRAW 0400-SHOW
               DEPENDING ON CHOICE-N.
           DISPLAY "NO SUCH CHOICE " CHOICE.
           GO TO 0100-MENU.
       0200-DEPOSIT.
           ACCEPT AMOUNT.
           ADD AMOUNT TO BALANCE.
           GO TO 0100-MENU.
       0300-WITHDRAW.
           ACCEPT AMOUNT.
           IF AMOUNT > BALANCE
               DISPLAY "TOO MUCH"
           ELSE
               SUBTRACT AMOUNT FROM BALANCE.
           GO TO 0100-MENU.
       0400-SHOW.
           MOVE BALANCE TO B-SHOW.
           DISPLAY "BALANCE" B-SHOW.
           GO TO 0100-MENU.
       0900-QUIT.
           DISPLAY "BYE".
           STOP RUN.
