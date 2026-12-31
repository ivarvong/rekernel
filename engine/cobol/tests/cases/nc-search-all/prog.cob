       IDENTIFICATION DIVISION.
       PROGRAM-ID. SRCHALL.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PART-TABLE.
           05  PART OCCURS 20 TIMES
                    ASCENDING KEY IS PART-NO
                    INDEXED BY PT.
               10  PART-NO      PIC 9(4).
               10  PART-QTY     PIC 9(3).
       01  DOWN-TABLE.
           05  DN OCCURS 7 TIMES DESCENDING KEY DN-KEY INDEXED BY DX.
               10  DN-KEY       PIC X(2).
               10  DN-VAL       PIC 9.
       01  N                    PIC 99.
       01  KEY-WANTED           PIC 9(4).
       01  HITS                 PIC 99 VALUE 0.
       PROCEDURE DIVISION.
       A-LOAD.
           PERFORM VARYING N FROM 1 BY 1 UNTIL N > 20
               COMPUTE PART-NO(N) = N * 7
               COMPUTE PART-QTY(N) = 1000 - N * N
           END-PERFORM.
           MOVE "ZZ1YY2XX3MM4CC5BB6AA7" TO DOWN-TABLE.
       B-FIND.
           PERFORM VARYING KEY-WANTED FROM 1 BY 1 UNTIL KEY-WANTED > 200
               SEARCH ALL PART
                   WHEN PART-NO(PT) = KEY-WANTED ADD 1 TO HITS
               END-SEARCH
           END-PERFORM.
           DISPLAY "HITS " HITS.
           MOVE 7 TO KEY-WANTED. PERFORM C-ONE.
           MOVE 140 TO KEY-WANTED. PERFORM C-ONE.
           MOVE 77 TO KEY-WANTED. PERFORM C-ONE.
           MOVE 78 TO KEY-WANTED. PERFORM C-ONE.
           SEARCH ALL DN
               AT END DISPLAY "CC MISSING"
               WHEN DN-KEY(DX) = "CC" DISPLAY "CC HAS " DN-VAL(DX).
           SEARCH ALL DN
               AT END DISPLAY "DD MISSING"
               WHEN DN-KEY(DX) = "DD" DISPLAY "DD HAS " DN-VAL(DX).
           STOP RUN.
       C-ONE.
           SEARCH ALL PART
               AT END DISPLAY KEY-WANTED " MISSING"
               WHEN PART-NO(PT) = KEY-WANTED
                   SET N TO PT
                   DISPLAY KEY-WANTED " AT " N " QTY " PART-QTY(PT)
           END-SEARCH.
