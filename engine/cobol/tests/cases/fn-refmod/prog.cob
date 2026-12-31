       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNREFM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PHRASE      PIC X(24) VALUE "every good boy does fine".
       01  W           PIC X(8).
       01  PTR         PIC 99 VALUE 1.
       01  OUT-T       PIC X(30) VALUE SPACES.
       01  O-PTR       PIC 99 VALUE 1.
       01  INITIALS    PIC X(5) VALUE SPACES.
       01  K           PIC 9 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM UNTIL PTR > 24
               UNSTRING PHRASE DELIMITED BY ALL SPACE INTO W
                   WITH POINTER PTR
               END-UNSTRING
               ADD 1 TO K
               MOVE FUNCTION UPPER-CASE(W(1:1)) TO INITIALS(K:1)
               STRING FUNCTION UPPER-CASE(W)(1:1)
                      FUNCTION TRIM(W(2:)) " " DELIMITED BY SIZE
                   INTO OUT-T WITH POINTER O-PTR
               DISPLAY K " " FUNCTION REVERSE(FUNCTION TRIM(W))
           END-PERFORM.
           DISPLAY "[" OUT-T "]".
           DISPLAY INITIALS.
           DISPLAY FUNCTION REVERSE(PHRASE)(1:9).
           STOP RUN.
