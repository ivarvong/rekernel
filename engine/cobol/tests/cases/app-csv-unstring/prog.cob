       IDENTIFICATION DIVISION.
       PROGRAM-ID. CSVREAD.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT CSV-FILE ASSIGN TO "products.csv"
               ORGANIZATION IS LINE SEQUENTIAL
               FILE STATUS IS CSV-STATUS.
       DATA DIVISION.
       FILE SECTION.
       FD  CSV-FILE.
       01  CSV-LINE                    PIC X(80).
       WORKING-STORAGE SECTION.
       01  CSV-STATUS                  PIC XX.
       01  FIELD-COUNT                 PIC 9(2) COMP.
       01  CHAR-PTR                    PIC 9(3) COMP.
       01  LINE-LEN                    PIC 9(3) COMP.
       01  FIELDS.
           05  FLD OCCURS 6 TIMES.
               10  FLD-TEXT            PIC X(20).
               10  FLD-DELIM           PIC X.
               10  FLD-LEN             PIC 9(2) COMP.
       01  F                           PIC 9(2) COMP.
       01  PRODUCT.
           05  P-ID                    PIC 9(4).
           05  P-PRICE                 PIC 9(5)V99.
           05  P-QTY                   PIC S9(5).
       01  WHOLE-PART                  PIC X(5) JUSTIFIED RIGHT.
       01  CENTS-PART                  PIC X(2).
       01  LINE-VALUE                  PIC S9(8)V99.
       01  CATEGORY-TABLE.
           05  CAT-USED                PIC 9(2) COMP VALUE 0.
           05  CAT OCCURS 10 TIMES INDEXED BY CX.
               10  CAT-NAME            PIC X(10).
               10  CAT-LINES           PIC 9(3).
               10  CAT-VALUE           PIC S9(8)V99.
       01  ED-VALUE                    PIC ---,---,--9.99.
       01  ED-LEN                      PIC Z9.
       01  LINE-NO                     PIC 9(3) VALUE 0.
       PROCEDURE DIVISION.
       MAIN-PARA.
           OPEN INPUT CSV-FILE.
           IF CSV-STATUS NOT = "00"
               DISPLAY "OPEN FAILED " CSV-STATUS
               STOP RUN.
           READ CSV-FILE.
           PERFORM SPLIT-LINE.
           DISPLAY "HEADER HAS " FIELD-COUNT " FIELDS".
           PERFORM VARYING F FROM 1 BY 1 UNTIL F > FIELD-COUNT
               DISPLAY "  " F " [" FLD-TEXT (F) "]"
           END-PERFORM.
           READ CSV-FILE.
           PERFORM UNTIL CSV-STATUS = "10"
               ADD 1 TO LINE-NO
               IF CSV-LINE = SPACES
                   DISPLAY "LINE " LINE-NO ": BLANK"
               ELSE
                   PERFORM SPLIT-LINE
                   PERFORM USE-LINE
               END-IF
               READ CSV-FILE
           END-PERFORM.
           CLOSE CSV-FILE.
           DISPLAY "CATEGORY   LINES          VALUE".
           PERFORM VARYING CX FROM 1 BY 1 UNTIL CX > CAT-USED
               MOVE CAT-VALUE (CX) TO ED-VALUE
               DISPLAY CAT-NAME (CX) "   " CAT-LINES (CX) " " ED-VALUE
           END-PERFORM.
           STOP RUN.
       SPLIT-LINE.
           MOVE SPACES TO FLD-TEXT (1) FLD-TEXT (2) FLD-TEXT (3)
                          FLD-TEXT (4) FLD-TEXT (5) FLD-TEXT (6).
           MOVE 0 TO LINE-LEN FIELD-COUNT.
           INSPECT FUNCTION REVERSE (CSV-LINE)
               TALLYING LINE-LEN FOR LEADING SPACES.
           COMPUTE LINE-LEN = 80 - LINE-LEN.
           MOVE 1 TO CHAR-PTR.
           PERFORM UNTIL CHAR-PTR > LINE-LEN OR FIELD-COUNT = 6
               ADD 1 TO FIELD-COUNT
               UNSTRING CSV-LINE (1:LINE-LEN) DELIMITED BY "," OR ";"
                   INTO FLD-TEXT (FIELD-COUNT)
                        DELIMITER IN FLD-DELIM (FIELD-COUNT)
                        COUNT IN FLD-LEN (FIELD-COUNT)
                   WITH POINTER CHAR-PTR
               END-UNSTRING
           END-PERFORM.
       USE-LINE.
           MOVE FLD-LEN (2) TO ED-LEN.
           DISPLAY "LINE " LINE-NO ": " FIELD-COUNT " FIELDS, NAME LEN "
               ED-LEN ", FIRST DELIMITER " FLD-DELIM (1).
           IF FIELD-COUNT < 5
               DISPLAY "  TOO SHORT, SKIPPED"
           ELSE
               IF FLD-TEXT (1) (1:FLD-LEN (1)) IS NOT NUMERIC
                   DISPLAY "  BAD ID " FLD-TEXT (1)
               ELSE
                   PERFORM CONVERT-FIELDS
                   PERFORM POST-CATEGORY
                   MOVE LINE-VALUE TO ED-VALUE
                   DISPLAY "  " P-ID " " FLD-TEXT (2) ED-VALUE
               END-IF
           END-IF.
       CONVERT-FIELDS.
           MOVE FUNCTION NUMVAL (FLD-TEXT (1)) TO P-ID.
           MOVE SPACES TO WHOLE-PART CENTS-PART.
           UNSTRING FLD-TEXT (4) DELIMITED BY "." OR ALL SPACES
               INTO WHOLE-PART CENTS-PART.
           INSPECT WHOLE-PART REPLACING LEADING SPACES BY ZEROS.
           INSPECT CENTS-PART REPLACING ALL SPACES BY ZEROS.
           COMPUTE P-PRICE = FUNCTION NUMVAL (WHOLE-PART)
               + FUNCTION NUMVAL (CENTS-PART) / 100.
           COMPUTE P-QTY = FUNCTION NUMVAL (FLD-TEXT (5)).
           MULTIPLY P-PRICE BY P-QTY GIVING LINE-VALUE.
       POST-CATEGORY.
           IF FLD-TEXT (3) = SPACES
               MOVE "(NONE)" TO FLD-TEXT (3).
           SET CX TO 1.
           SEARCH CAT VARYING CX
               AT END DISPLAY "  CATEGORY TABLE FULL"
               WHEN CX > CAT-USED
                   ADD 1 TO CAT-USED
                   MOVE FLD-TEXT (3) TO CAT-NAME (CX)
                   MOVE 1 TO CAT-LINES (CX)
                   MOVE LINE-VALUE TO CAT-VALUE (CX)
               WHEN CAT-NAME (CX) = FLD-TEXT (3)
                   ADD 1 TO CAT-LINES (CX)
                   ADD LINE-VALUE TO CAT-VALUE (CX)
           END-SEARCH.
