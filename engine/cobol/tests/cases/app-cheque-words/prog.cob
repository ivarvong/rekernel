       IDENTIFICATION DIVISION.
       PROGRAM-ID. CHEQUES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SMALL-WORDS-TEXT.
           05  FILLER PIC X(50) VALUE
               "ONE       TWO       THREE     FOUR      FIVE      ".
           05  FILLER PIC X(50) VALUE
               "SIX       SEVEN     EIGHT     NINE      TEN       ".
           05  FILLER PIC X(50) VALUE
               "ELEVEN    TWELVE    THIRTEEN  FOURTEEN  FIFTEEN   ".
           05  FILLER PIC X(40) VALUE
               "SIXTEEN   SEVENTEEN EIGHTEEN  NINETEEN  ".
       01  FILLER REDEFINES SMALL-WORDS-TEXT.
           05  SMALL-WORD          PIC X(10) OCCURS 19.
       01  TENS-WORDS-TEXT.
           05  FILLER              PIC X(32)
               VALUE "TWENTY  THIRTY  FORTY   FIFTY   ".
           05  FILLER              PIC X(32)
               VALUE "SIXTY   SEVENTY EIGHTY  NINETY  ".
       01  FILLER REDEFINES TENS-WORDS-TEXT.
           05  TENS-WORD           PIC X(8) OCCURS 8.
       01  CHEQUE-DATA.
           05  FILLER PIC X(27) VALUE "J. P. MORGAN    00001000000".
           05  FILLER PIC X(27) VALUE "TAX COLLECTOR   00001234567".
           05  FILLER PIC X(27) VALUE "PETTY CASH      00000000099".
           05  FILLER PIC X(27) VALUE "LANDLORD        00000090000".
           05  FILLER PIC X(27) VALUE "CITY OF ALBANY  00711019100".
           05  FILLER PIC X(27) VALUE "NOBODY          00000000000".
           05  FILLER PIC X(27) VALUE "THE LOTTERY     99999999999".
       01  CHEQUES REDEFINES CHEQUE-DATA.
           05  CHEQUE OCCURS 7 INDEXED BY CX.
               10  PAYEE           PIC X(16).
               10  AMOUNT          PIC 9(9)V99.
       01  AMOUNT-SPLIT.
           05  MILLIONS            PIC 9(3).
           05  THOUSANDS           PIC 9(3).
           05  UNITS               PIC 9(3).
           05  CENTS               PIC 99.
       01  AMOUNT-WHOLE REDEFINES AMOUNT-SPLIT PIC 9(9)V99.
       01  GROUP-3                 PIC 9(3).
       01  GROUP-DIGITS REDEFINES GROUP-3.
           05  HUNDREDS            PIC 9.
           05  BELOW-100           PIC 99.
           05  FILLER REDEFINES BELOW-100.
               10  TENS            PIC 9.
               10  ONES            PIC 9.
       01  WORDS-LINE              PIC X(120).
       01  WP                      PIC 999.
       01  PROTECTED-AMOUNT        PIC $***,***,**9.99.
       01  CHEQUE-NO               PIC 9(6) VALUE 200301.
       01  FILL-LEN                PIC 999.
       PROCEDURE DIVISION.
       WRITE-CHEQUES.
           PERFORM VARYING CX FROM 1 BY 1 UNTIL CX > 7
               MOVE AMOUNT (CX) TO AMOUNT-WHOLE PROTECTED-AMOUNT
               DISPLAY "NO. " CHEQUE-NO "  PAY TO " PAYEE (CX)
                   PROTECTED-AMOUNT
               PERFORM MAKE-WORDS
               DISPLAY "  " WORDS-LINE (1:60)
               IF WP > 61 DISPLAY "  " WORDS-LINE (61:60) END-IF
               ADD 1 TO CHEQUE-NO
           END-PERFORM.
           STOP RUN.
       MAKE-WORDS.
           MOVE SPACES TO WORDS-LINE.
           MOVE 1 TO WP.
           IF AMOUNT-WHOLE = ZERO
               STRING "** VOID **" DELIMITED BY SIZE
                   INTO WORDS-LINE POINTER WP
           ELSE
               PERFORM MAKE-AMOUNT
           END-IF.
       MAKE-AMOUNT.
           IF MILLIONS > 0
               MOVE MILLIONS TO GROUP-3
               PERFORM GROUP-WORDS
               STRING "MILLION " DELIMITED BY SIZE
                   INTO WORDS-LINE POINTER WP
           END-IF.
           IF THOUSANDS > 0
               MOVE THOUSANDS TO GROUP-3
               PERFORM GROUP-WORDS
               STRING "THOUSAND " DELIMITED BY SIZE
                   INTO WORDS-LINE POINTER WP
           END-IF.
           IF UNITS > 0
               MOVE UNITS TO GROUP-3
               PERFORM GROUP-WORDS
           END-IF.
           IF WP = 1
               STRING "ZERO " DELIMITED BY SIZE
                   INTO WORDS-LINE POINTER WP
           END-IF.
           STRING "AND " CENTS "/100" DELIMITED BY SIZE
               INTO WORDS-LINE POINTER WP.
           IF WP < 60
               COMPUTE FILL-LEN = 61 - WP
               MOVE ALL "*" TO WORDS-LINE (WP:FILL-LEN)
           END-IF.
       GROUP-WORDS.
           IF HUNDREDS > 0
               STRING SMALL-WORD (HUNDREDS) DELIMITED BY SPACE
                      " HUNDRED " DELIMITED BY SIZE
                   INTO WORDS-LINE POINTER WP
           END-IF.
           EVALUATE TRUE
               WHEN BELOW-100 = 0
                   CONTINUE
               WHEN BELOW-100 < 20
                   STRING SMALL-WORD (BELOW-100) DELIMITED BY SPACE
                          " " DELIMITED BY SIZE
                       INTO WORDS-LINE POINTER WP
               WHEN ONES = 0
                   STRING TENS-WORD (TENS - 1) DELIMITED BY SPACE
                          " " DELIMITED BY SIZE
                       INTO WORDS-LINE POINTER WP
               WHEN OTHER
                   STRING TENS-WORD (TENS - 1) DELIMITED BY SPACE
                          "-" DELIMITED BY SIZE
                          SMALL-WORD (ONES) DELIMITED BY SPACE
                          " " DELIMITED BY SIZE
                       INTO WORDS-LINE POINTER WP
           END-EVALUATE.
