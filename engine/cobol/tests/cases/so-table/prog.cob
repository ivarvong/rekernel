       IDENTIFICATION DIVISION.
       PROGRAM-ID. SORTTAB.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  FRUIT-DATA        PIC X(36) VALUE
           "pear  fig   apple kiwi  bananacherry".
       01  FRUITS REDEFINES FRUIT-DATA.
           05  FRUIT         PIC X(6) OCCURS 6 TIMES
                             INDEXED BY F-IX.
       01  NUMS.
           05  NUM-ENT       OCCURS 7 TIMES ASCENDING KEY IS NUM
                             INDEXED BY N-IX.
               10  NUM       PIC S9(3).
               10  ORIG      PIC 9.
       01  N                 PIC 9.
       01  E                 PIC -ZZ9.
       PROCEDURE DIVISION.
       MAIN.
           SORT FRUIT ASCENDING KEY FRUIT.
           PERFORM VARYING F-IX FROM 1 BY 1 UNTIL F-IX > 6
               DISPLAY "[" FRUIT(F-IX) "]" WITH NO ADVANCING
           END-PERFORM.
           DISPLAY " ".
           SORT FRUIT DESCENDING KEY FRUIT.
           PERFORM VARYING F-IX FROM 1 BY 1 UNTIL F-IX > 6
               DISPLAY "[" FRUIT(F-IX) "]" WITH NO ADVANCING
           END-PERFORM.
           DISPLAY " ".
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 7
               COMPUTE NUM(N) = FUNCTION MOD(N * 5, 7) * 10 - 30
               MOVE N TO ORIG(N)
           END-PERFORM.
           PERFORM SHOW-NUMS.
           SORT NUM-ENT ON ASCENDING KEY NUM.
           PERFORM SHOW-NUMS.
           SEARCH ALL NUM-ENT
               AT END DISPLAY "NOT FOUND"
               WHEN NUM(N-IX) = 20
                   DISPLAY "20 CAME FROM " ORIG(N-IX)
           END-SEARCH.
           SORT NUM-ENT ON DESCENDING KEY ORIG.
           PERFORM SHOW-NUMS.
           STOP RUN.
       SHOW-NUMS.
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 7
               MOVE NUM(N) TO E
               DISPLAY E "/" ORIG(N) NO ADVANCING
           END-PERFORM.
           DISPLAY ".".
