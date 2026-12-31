       IDENTIFICATION DIVISION.
       PROGRAM-ID. EVALTEXT.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  CMD-WORD       PIC X(8).
       01  WORD-LIST.
           05  FILLER     PIC X(40) VALUE
               "ADD     add     DELETE  LIST    QUIT!   ".
           05  FILLER     PIC X(24) VALUE "        MOVE    00000000".
       01  FILLER REDEFINES WORD-LIST.
           05  WL         PIC X(8) OCCURS 8.
       01  W              PIC 9.
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING W FROM 1 BY 1 UNTIL W > 8
               MOVE WL(W) TO CMD-WORD
               DISPLAY "[" CMD-WORD "] " WITH NO ADVANCING
               EVALUATE CMD-WORD
                   WHEN "ADD" DISPLAY "ADDING"
                   WHEN "DEL" THRU "DEM" DISPLAY "DELETING"
                   WHEN SPACES DISPLAY "BLANK"
                   WHEN ZEROS DISPLAY "ALL ZEROS"
                   WHEN "L" THRU "MZZZ" DISPLAY "FROM L TO MZZZ"
                   WHEN NOT < "a" DISPLAY "LOWER CASE"
                   WHEN OTHER DISPLAY "UNKNOWN"
               END-EVALUATE
               EVALUATE CMD-WORD(1:1) ALSO CMD-WORD(4:1)
                   WHEN "A" ALSO SPACE DISPLAY "  SHORT A WORD"
                   WHEN ANY ALSO "T" DISPLAY "  T IN PLACE 4"
               END-EVALUATE
           END-PERFORM.
           STOP RUN.
