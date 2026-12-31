       IDENTIFICATION DIVISION.
       PROGRAM-ID. SCANNER.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
      * STATES: 1 START 2 NAME 3 NUMBER 4 FRACTION 5 STRING 6 COMMENT
      * 7 = EMIT AND LOOK AGAIN, 8 = EMIT AFTER THIS ONE, 9 = BAD
      * CLASSES: 1 LETTER 2 DIGIT 3 POINT 4 QUOTE 5 HASH 6 SPACE 7 OTHER
       01  TRANSITION-VALUES.
           05  FILLER PIC X(7) VALUE "2385618".
           05  FILLER PIC X(7) VALUE "2277777".
           05  FILLER PIC X(7) VALUE "9347777".
           05  FILLER PIC X(7) VALUE "9497777".
           05  FILLER PIC X(7) VALUE "5558555".
           05  FILLER PIC X(7) VALUE "6666666".
       01  TRANSITIONS REDEFINES TRANSITION-VALUES.
           05  STATE-ROW OCCURS 6.
               10  NEXT-STATE      PIC 9 OCCURS 7.
       01  STATE-NAMES             PIC X(48) VALUE
           "SYMBOL  NAME    NUMBER  NUMBER  STRING  COMMENT ".
       01  FILLER REDEFINES STATE-NAMES.
           05  STATE-NAME          PIC X(8) OCCURS 6.
       01  SOURCE-TEXTS.
           05  FILLER PIC X(40) VALUE
               "rate1 = 12.75 * (hours + 3)  # pay".
           05  FILLER PIC X(40) VALUE "say 'it is 5 # o clock' twice".
           05  FILLER PIC X(40) VALUE "x=1.2.3; y=4z".
           05  FILLER PIC X(40) VALUE "'never closed".
           05  FILLER PIC X(40) VALUE SPACES.
       01  FILLER REDEFINES SOURCE-TEXTS.
           05  SOURCE-TEXT         PIC X(40) OCCURS 5.
       01  S                       PIC 9.
       01  P                       PIC 99.
       01  STATE-NOW               PIC 9.
       01  STATE-NEW               PIC 9.
       01  CLASS-NOW               PIC 9.
       01  ONE-CHAR                PIC X.
       01  TOKEN                   PIC X(40).
       01  TOKEN-LEN               PIC 99.
       01  TOKEN-COUNTS.
           05  TOKEN-COUNT         PIC 99 OCCURS 6 VALUE 0.
       01  ERRORS-SEEN             PIC 99 VALUE 0.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM SCAN-LINE VARYING S FROM 1 BY 1 UNTIL S > 5.
           PERFORM VARYING S FROM 1 BY 1 UNTIL S > 6
               DISPLAY STATE-NAME (S) TOKEN-COUNT (S)
           END-PERFORM.
           DISPLAY "ERRORS  " ERRORS-SEEN.
           STOP RUN.
       SCAN-LINE.
           DISPLAY "LINE " S.
           MOVE 1 TO STATE-NOW P.
           MOVE SPACES TO TOKEN.
           MOVE 0 TO TOKEN-LEN.
           PERFORM UNTIL P > 40
               MOVE SOURCE-TEXT (S) (P:1) TO ONE-CHAR
               PERFORM CLASSIFY
               MOVE NEXT-STATE (STATE-NOW, CLASS-NOW) TO STATE-NEW
               EVALUATE STATE-NEW
                   WHEN 7
                       PERFORM EMIT-TOKEN
                   WHEN 8
                       IF CLASS-NOW NOT = 4 PERFORM KEEP-CHAR END-IF
                       PERFORM EMIT-TOKEN
                       ADD 1 TO P
                   WHEN 9
                       DISPLAY "  BAD CHARACTER " ONE-CHAR " AFTER "
                           TOKEN (1:10)
                       ADD 1 TO ERRORS-SEEN
                       MOVE SPACES TO TOKEN
                       MOVE 0 TO TOKEN-LEN
                       MOVE 1 TO STATE-NOW
                   WHEN OTHER
                       IF STATE-NEW NOT = 1 AND
                           (STATE-NOW NOT = 1 OR STATE-NEW < 5)
                           PERFORM KEEP-CHAR
                       END-IF
                       MOVE STATE-NEW TO STATE-NOW
                       ADD 1 TO P
               END-EVALUATE
           END-PERFORM.
           IF STATE-NOW = 5
               DISPLAY "  STRING IS NOT CLOSED"
               ADD 1 TO ERRORS-SEEN
           ELSE
               IF STATE-NOW > 1 PERFORM EMIT-TOKEN.
       CLASSIFY.
           EVALUATE TRUE
               WHEN ONE-CHAR = SPACE               MOVE 6 TO CLASS-NOW
               WHEN ONE-CHAR IS ALPHABETIC         MOVE 1 TO CLASS-NOW
               WHEN ONE-CHAR IS NUMERIC            MOVE 2 TO CLASS-NOW
               WHEN ONE-CHAR = "."                 MOVE 3 TO CLASS-NOW
               WHEN ONE-CHAR = "'"                 MOVE 4 TO CLASS-NOW
               WHEN ONE-CHAR = "#"                 MOVE 5 TO CLASS-NOW
               WHEN OTHER                          MOVE 7 TO CLASS-NOW
           END-EVALUATE.
       KEEP-CHAR.
           ADD 1 TO TOKEN-LEN.
           MOVE ONE-CHAR TO TOKEN (TOKEN-LEN:1).
       EMIT-TOKEN.
           IF TOKEN-LEN = 0
               DISPLAY "  " STATE-NAME (STATE-NOW) "[]"
           ELSE
               DISPLAY "  " STATE-NAME (STATE-NOW)
                   "[" TOKEN (1:TOKEN-LEN) "]".
           ADD 1 TO TOKEN-COUNT (STATE-NOW).
           MOVE SPACES TO TOKEN.
           MOVE 0 TO TOKEN-LEN.
           MOVE 1 TO STATE-NOW.
