       IDENTIFICATION DIVISION.
       PROGRAM-ID. UNLOOP.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  DATA-LINE     PIC X(40) VALUE "12 7   150 3 0 28".
       01  TOKEN         PIC X(6).
       01  TOK-LEN       PIC 99.
       01  NUM           PIC 9(6).
       01  PTR           PIC 99 VALUE 1.
       01  TOTAL         PIC 9(6) VALUE 0.
       01  CNT           PIC 99 VALUE 0.
       01  MAXI          PIC 9(6) VALUE 0.
       01  AVG           PIC ZZ9.99.
       01  DONE-SW       PIC X VALUE "N".
           88  DONE      VALUE "Y".
       PROCEDURE DIVISION.
       MAIN-LINE.
           PERFORM UNTIL DONE
               UNSTRING DATA-LINE DELIMITED BY ALL SPACES
                   INTO TOKEN COUNT IN TOK-LEN
                   WITH POINTER PTR
               END-UNSTRING
               IF TOK-LEN = 0
                   SET DONE TO TRUE
               ELSE
                   MOVE TOKEN(1:TOK-LEN) TO NUM
                   ADD NUM TO TOTAL
                   ADD 1 TO CNT
                   IF NUM > MAXI MOVE NUM TO MAXI END-IF
                   DISPLAY "TOKEN [" TOKEN "] LEN " TOK-LEN " NUM " NUM
                       " PTR " PTR
               END-IF
               IF PTR > 40 SET DONE TO TRUE END-IF
           END-PERFORM.
           DIVIDE TOTAL BY CNT GIVING AVG ROUNDED.
           DISPLAY "COUNT " CNT " TOTAL " TOTAL " MAX " MAXI
               " AVERAGE " AVG.
           STOP RUN.
