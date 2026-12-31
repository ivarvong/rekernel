       IDENTIFICATION DIVISION.
       PROGRAM-ID. INVPRINT.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT ORDER-LINES ASSIGN TO "orders.txt"
               LINE SEQUENTIAL FILE STATUS IS FS-ORDERS.
       DATA DIVISION.
       FILE SECTION.
       FD  ORDER-LINES.
       01  ORDER-LINE.
           05 OL-CUSTOMER          PIC X(6).
           05 OL-ITEM              PIC X(14).
           05 OL-QTY               PIC 9(4).
           05 OL-PRICE             PIC 9(4)V99.
           05 OL-DISC              PIC 9(2).
       WORKING-STORAGE SECTION.
       01  FS-ORDERS               PIC XX.
       01  SWITCHES.
           05 SW-END               PIC 9 VALUE 0.
              88 NO-MORE-ORDERS    VALUE 1.
       01  PAGE-CONTROL.
           05 LINES-USED           PIC 99    VALUE 99.
           05 LINES-PER-PAGE       PIC 99    VALUE 5.
           05 PAGE-NO              PIC 999   VALUE 0.
       01  INVOICE-WORK.
           05 PREV-CUSTOMER        PIC X(6)  VALUE SPACES.
           05 INVOICE-NO           PIC 9(5)  VALUE 70100.
           05 LINE-AMOUNT          PIC S9(7)V99.
           05 DISC-AMOUNT          PIC S9(5)V99.
           05 INVOICE-TOTAL        PIC S9(8)V99.
           05 TAX-AMOUNT           PIC S9(6)V99.
           05 GRAND-TOTAL          PIC S9(9)V99 VALUE 0.
       01  LINE-RULE               PIC X(48) VALUE ALL "=".
       01  PAGE-HEAD.
           05 FILLER               PIC X(8)  VALUE "INVOICE ".
           05 PH-NUMBER            PIC 9(5).
           05 FILLER               PIC X(11) VALUE "  CUSTOMER ".
           05 PH-CUSTOMER          PIC X(6).
           05 FILLER               PIC X(10) VALUE "    PAGE: ".
           05 PH-PAGE              PIC ZZ9.
       01  ITEM-HEAD.
           05 FILLER PIC X(16) VALUE "ITEM".
           05 FILLER PIC X(6)  VALUE "  QTY".
           05 FILLER PIC X(10) VALUE "    PRICE".
           05 FILLER PIC X(5)  VALUE "DISC".
           05 FILLER PIC X(13) VALUE "       AMOUNT".
       01  ITEM-LINE.
           05 IL-ITEM              PIC X(14)BB.
           05 IL-QTY               PIC Z,ZZ9.
           05 IL-PRICE             PIC BZ,ZZ9.99.
           05 IL-DISC              PIC BZ9.
           05 IL-PCT               PIC X.
           05 IL-AMOUNT            PIC BBB***,**9.99.
       01  TOTAL-LINE.
           05 TL-TEXT              PIC X(34).
           05 TL-AMOUNT            PIC $$$,$$$,$$9.99.
       PROCEDURE DIVISION.
       MAIN-CONTROL.
           OPEN INPUT ORDER-LINES
           IF FS-ORDERS NOT = "00"
               DISPLAY "CANNOT OPEN, STATUS " FS-ORDERS
               STOP RUN
           END-IF
           PERFORM GET-ORDER
           PERFORM UNTIL NO-MORE-ORDERS
               PERFORM START-INVOICE
               PERFORM PRINT-ITEM
                   UNTIL NO-MORE-ORDERS OR OL-CUSTOMER NOT =
                       PREV-CUSTOMER
               PERFORM END-INVOICE
           END-PERFORM
           CLOSE ORDER-LINES
           MOVE "ALL INVOICES" TO TL-TEXT
           MOVE GRAND-TOTAL TO TL-AMOUNT
           DISPLAY TOTAL-LINE
           STOP RUN.

       START-INVOICE.
           ADD 1 TO INVOICE-NO
           MOVE OL-CUSTOMER TO PREV-CUSTOMER
           MOVE 0 TO PAGE-NO INVOICE-TOTAL
           PERFORM NEW-PAGE.

       NEW-PAGE.
           ADD 1 TO PAGE-NO
           MOVE INVOICE-NO TO PH-NUMBER
           MOVE PREV-CUSTOMER TO PH-CUSTOMER
           MOVE PAGE-NO TO PH-PAGE
           DISPLAY PAGE-HEAD
           DISPLAY ITEM-HEAD
           MOVE 0 TO LINES-USED
           IF PAGE-NO > 1
               MOVE "BROUGHT FORWARD" TO TL-TEXT
               MOVE INVOICE-TOTAL TO TL-AMOUNT
               DISPLAY TOTAL-LINE
               ADD 1 TO LINES-USED
           END-IF.

       PRINT-ITEM.
           IF LINES-USED >= LINES-PER-PAGE
               MOVE "CARRIED FORWARD" TO TL-TEXT
               MOVE INVOICE-TOTAL TO TL-AMOUNT
               DISPLAY TOTAL-LINE
               DISPLAY LINE-RULE
               PERFORM NEW-PAGE
           END-IF
           COMPUTE LINE-AMOUNT = OL-QTY * OL-PRICE
           COMPUTE DISC-AMOUNT ROUNDED = LINE-AMOUNT * OL-DISC / 100
           SUBTRACT DISC-AMOUNT FROM LINE-AMOUNT
           ADD LINE-AMOUNT TO INVOICE-TOTAL
           MOVE SPACES TO ITEM-LINE
           MOVE OL-ITEM TO IL-ITEM
           MOVE OL-QTY TO IL-QTY
           MOVE OL-PRICE TO IL-PRICE
           IF OL-DISC > 0
               MOVE OL-DISC TO IL-DISC
               MOVE "%" TO IL-PCT
           END-IF
           MOVE LINE-AMOUNT TO IL-AMOUNT
           DISPLAY ITEM-LINE
           ADD 1 TO LINES-USED
           PERFORM GET-ORDER.

       END-INVOICE.
           MOVE "SUBTOTAL" TO TL-TEXT
           MOVE INVOICE-TOTAL TO TL-AMOUNT
           DISPLAY TOTAL-LINE
           COMPUTE TAX-AMOUNT ROUNDED = INVOICE-TOTAL * 0.0825
           MOVE "SALES TAX 8.25%" TO TL-TEXT
           MOVE TAX-AMOUNT TO TL-AMOUNT
           DISPLAY TOTAL-LINE
           ADD TAX-AMOUNT TO INVOICE-TOTAL
           ADD INVOICE-TOTAL TO GRAND-TOTAL
           MOVE "PLEASE PAY" TO TL-TEXT
           MOVE INVOICE-TOTAL TO TL-AMOUNT
           DISPLAY TOTAL-LINE
           DISPLAY " ".

       GET-ORDER.
           READ ORDER-LINES
               AT END SET NO-MORE-ORDERS TO TRUE
           END-READ.
