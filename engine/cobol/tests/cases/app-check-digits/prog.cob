       IDENTIFICATION DIVISION.
       PROGRAM-ID. CHECKDIG.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SAMPLE-DATA.
           05  FILLER  PIC X(23) VALUE "L4539578763621486".
           05  FILLER  PIC X(23) VALUE "L4539578763621487".
           05  FILLER  PIC X(23) VALUE "L79927398713".
           05  FILLER  PIC X(23) VALUE "L49927398A16".
           05  FILLER  PIC X(23) VALUE "I0-306-40615-2".
           05  FILLER  PIC X(23) VALUE "I0-8044-2957-X".
           05  FILLER  PIC X(23) VALUE "I0-306-40615-3".
           05  FILLER  PIC X(23) VALUE "I0-306-4061".
           05  FILLER  PIC X(23) VALUE "E9780306406157".
           05  FILLER  PIC X(23) VALUE "E4006381333931".
           05  FILLER  PIC X(23) VALUE "E4006381333913".
           05  FILLER  PIC X(23) VALUE "M794001010123456789".
           05  FILLER  PIC X(23) VALUE "M97".
           05  FILLER  PIC X(23) VALUE "?123".
       01  SAMPLES REDEFINES SAMPLE-DATA.
           05  SAMPLE              OCCURS 14 TIMES INDEXED BY SX.
               10  SAMPLE-KIND     PIC X.
               10  SAMPLE-TEXT     PIC X(22).
       01  CLEAN-AREA.
           05  CLEAN-TEXT          PIC X(22).
           05  CLEAN-CHARS REDEFINES CLEAN-TEXT.
               10  CLEAN-CHAR      PIC X OCCURS 22.
           05  CLEAN-DIGITS REDEFINES CLEAN-TEXT.
               10  CLEAN-DIGIT     PIC 9 OCCURS 22.
           05  CLEAN-LEN           PIC 9(2).
       01  WORK-FIELDS COMP.
           05  I                   PIC 9(4).
           05  W                   PIC 9(4).
           05  TOTAL-SUM           PIC 9(6).
           05  PRODUCT             PIC 9(4).
           05  PARITY              PIC 9(4).
           05  QUOT                PIC 9(6).
           05  REST                PIC 9(6).
       01  RESULT-TEXT             PIC X(20).
       01  VALID-COUNT             PIC 99 VALUE 0.
       01  CHECK-DIGIT             PIC 9.
       01  REST-OUT                PIC 99.
       PROCEDURE DIVISION.
       START-HERE.
           PERFORM TEST-SAMPLE VARYING SX FROM 1 BY 1 UNTIL SX > 14.
           DISPLAY "VALID: " VALID-COUNT.
           PERFORM MAKE-DIGITS.
           STOP RUN.
       TEST-SAMPLE.
           PERFORM CLEAN-UP.
           EVALUATE SAMPLE-KIND (SX) ALSO TRUE
               WHEN "L" ALSO CLEAN-TEXT (1:CLEAN-LEN) IS NUMERIC
                   PERFORM LUHN
               WHEN "E" ALSO CLEAN-LEN = 13
                   PERFORM EAN-13
               WHEN "I" ALSO CLEAN-LEN = 10
                   PERFORM ISBN-10
               WHEN "I" ALSO ANY
                   MOVE "WRONG LENGTH" TO RESULT-TEXT
               WHEN "M" ALSO ANY
                   PERFORM MOD-97
               WHEN OTHER
                   MOVE "NOT TESTED" TO RESULT-TEXT
           END-EVALUATE.
           IF RESULT-TEXT (1:5) = "VALID" ADD 1 TO VALID-COUNT.
           DISPLAY SAMPLE-KIND (SX) " " SAMPLE-TEXT (SX) CLEAN-LEN
                   " " RESULT-TEXT.
       CLEAN-UP.
           MOVE SPACES TO CLEAN-TEXT RESULT-TEXT.
           MOVE 0 TO CLEAN-LEN.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 22
               IF SAMPLE-TEXT (SX) (I:1) NOT = SPACE AND NOT = "-"
                   ADD 1 TO CLEAN-LEN
                   MOVE SAMPLE-TEXT (SX) (I:1) TO CLEAN-CHAR (CLEAN-LEN)
               END-IF
           END-PERFORM.
       LUHN.
           MOVE 0 TO TOTAL-SUM.
           MOVE 0 TO PARITY.
           PERFORM VARYING I FROM CLEAN-LEN BY -1 UNTIL I = 0
               MULTIPLY CLEAN-DIGIT (I) BY 1 GIVING PRODUCT
               IF PARITY = 1
                   ADD PRODUCT TO PRODUCT
                   IF PRODUCT > 9 SUBTRACT 9 FROM PRODUCT END-IF
               END-IF
               ADD PRODUCT TO TOTAL-SUM
               SUBTRACT PARITY FROM 1 GIVING PARITY
           END-PERFORM.
           DIVIDE TOTAL-SUM BY 10 GIVING QUOT REMAINDER REST.
           PERFORM JUDGE.
       ISBN-10.
           MOVE 0 TO TOTAL-SUM.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 10
               COMPUTE W = 11 - I
               IF I = 10 AND CLEAN-CHAR (10) = "X"
                   ADD 10 TO TOTAL-SUM
               ELSE
                   COMPUTE TOTAL-SUM = TOTAL-SUM + W * CLEAN-DIGIT (I)
               END-IF
           END-PERFORM.
           DIVIDE TOTAL-SUM BY 11 GIVING QUOT REMAINDER REST.
           PERFORM JUDGE.
       EAN-13.
           PERFORM EAN-SUM.
           ADD CLEAN-DIGIT (13) TO TOTAL-SUM.
           DIVIDE TOTAL-SUM BY 10 GIVING QUOT REMAINDER REST.
           PERFORM JUDGE.
       EAN-SUM.
           MOVE 0 TO TOTAL-SUM.
           MOVE 1 TO W.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 12
               COMPUTE TOTAL-SUM = TOTAL-SUM + W * CLEAN-DIGIT (I)
               SUBTRACT W FROM 4 GIVING W
           END-PERFORM.
       MOD-97.
           MOVE 0 TO REST.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > CLEAN-LEN
               COMPUTE TOTAL-SUM = REST * 10 + CLEAN-DIGIT (I)
               DIVIDE TOTAL-SUM BY 97 GIVING QUOT REMAINDER REST
           END-PERFORM.
           IF REST = 1
               MOVE "VALID" TO RESULT-TEXT
           ELSE
               MOVE REST TO REST-OUT
               STRING "REST " REST-OUT DELIMITED BY SIZE
                   INTO RESULT-TEXT.
       JUDGE.
           IF REST = 0
               MOVE "VALID" TO RESULT-TEXT
           ELSE
               MOVE "INVALID" TO RESULT-TEXT.
       MAKE-DIGITS.
           MOVE "978013110362" TO CLEAN-TEXT.
           PERFORM EAN-SUM.
           DIVIDE TOTAL-SUM BY 10 GIVING QUOT REMAINDER REST.
           COMPUTE CHECK-DIGIT = FUNCTION MOD (10 - REST, 10).
           DISPLAY "CHECK DIGIT FOR " CLEAN-TEXT (1:12) " IS "
               CHECK-DIGIT.
           MOVE "123456789012" TO CLEAN-TEXT.
           PERFORM EAN-SUM.
           COMPUTE REST = FUNCTION MOD (TOTAL-SUM 10).
           COMPUTE CHECK-DIGIT = FUNCTION MOD (10 - REST 10).
           DISPLAY "CHECK DIGIT FOR " CLEAN-TEXT (1:12) " IS "
               CHECK-DIGIT.
