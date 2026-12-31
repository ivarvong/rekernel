       IDENTIFICATION DIVISION.
       PROGRAM-ID. EDTOX.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PRICE-ED       PIC ZZZ9.99.
       01  DATE-ED        PIC XX/XX/XX.
       01  CODE-ED        PIC XXBXXX0XX.
       01  NAME-ED        PIC ABABA.
       01  T-5            PIC X(5).
       01  T-12           PIC X(12).
       01  T-J            PIC X(12) JUSTIFIED RIGHT.
       PROCEDURE DIVISION.
       BEGIN-HERE.
           MOVE 12.5 TO PRICE-ED
           MOVE PRICE-ED TO T-5 T-12 T-J
           DISPLAY "PRICE [" PRICE-ED "] [" T-5 "] [" T-12 "] [" T-J "]"
           MOVE "123126" TO DATE-ED
           MOVE DATE-ED TO T-5 T-12 T-J
           DISPLAY "DATE  [" DATE-ED "] [" T-5 "] [" T-12 "] [" T-J "]"
           MOVE "ABCDEFGHIJ" TO CODE-ED
           MOVE CODE-ED TO T-5 T-12
           DISPLAY "CODE  [" CODE-ED "] [" T-5 "] [" T-12 "]"
           MOVE "AB" TO CODE-ED
           DISPLAY "SHORT [" CODE-ED "]"
           MOVE "XYZ" TO NAME-ED
           DISPLAY "NAME  [" NAME-ED "]"
           MOVE 7 TO CODE-ED
           DISPLAY "SEVEN [" CODE-ED "]"
           MOVE T-12 TO CODE-ED
           DISPLAY "AGAIN [" CODE-ED "]"
           STOP RUN.
