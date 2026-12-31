       IDENTIFICATION DIVISION.
       PROGRAM-ID. ODO.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  N-ITEMS           PIC 99 VALUE 5.
       01  LIST-REC.
           05  LIST-HEAD     PIC X(2) VALUE "L:".
           05  ITEM          PIC X(3) OCCURS 1 TO 8 TIMES
                             DEPENDING ON N-ITEMS INDEXED BY IX.
       01  WIDE              PIC X(26).
       01  L                 PIC 99.
       PROCEDURE DIVISION.
       VARIABLE.
           PERFORM VARYING IX FROM 1 BY 1 UNTIL IX > N-ITEMS
               SET L TO IX
               STRING "i" L DELIMITED BY SIZE INTO ITEM(IX)
           END-PERFORM.
           DISPLAY "5 ITEMS [" LIST-REC "]".
           COMPUTE L = FUNCTION LENGTH(LIST-REC).
           DISPLAY "LENGTH  " L.
           MOVE 2 TO N-ITEMS.
           DISPLAY "2 ITEMS [" LIST-REC "]".
           COMPUTE L = FUNCTION LENGTH(LIST-REC).
           DISPLAY "LENGTH  " L.
           MOVE LIST-REC TO WIDE.
           DISPLAY "MOVED   [" WIDE "]".
           MOVE 5 TO N-ITEMS.
           DISPLAY "AGAIN 5 [" LIST-REC "]".
           SET IX TO 1.
           SEARCH ITEM AT END DISPLAY "i04 NOT FOUND"
               WHEN ITEM(IX) = "i04" DISPLAY "i04 FOUND".
           MOVE 3 TO N-ITEMS.
           SET IX TO 1.
           SEARCH ITEM AT END DISPLAY "i04 NOT FOUND"
               WHEN ITEM(IX) = "i04" DISPLAY "i04 FOUND".
           IF LIST-REC = "L:i01i02i03" DISPLAY "COMPARES EQUAL".
           STOP RUN.
