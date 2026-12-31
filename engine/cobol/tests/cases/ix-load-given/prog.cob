       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXLOAD.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT RAW-FILE ASSIGN "raw.txt" LINE SEQUENTIAL.
           SELECT CATALOG ASSIGN "catalog.idx"
               ORGANIZATION INDEXED ACCESS DYNAMIC
               RECORD KEY C-CODE
               ALTERNATE RECORD KEY C-GROUP WITH DUPLICATES
               ALTERNATE RECORD KEY C-PRICE WITH DUPLICATES
               FILE STATUS C-ST.
           SELECT QUERIES ASSIGN "queries.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  RAW-FILE.
       01  RAW-REC              PIC X(20).
       FD  CATALOG.
       01  C-REC.
           05  C-CODE           PIC X(4).
           05  C-GROUP          PIC X(5).
           05  C-PRICE          PIC 9(4).
           05  C-NAME           PIC X(7).
       FD  QUERIES.
       01  Q-REC.
           05  Q-KIND           PIC X.
           05  Q-ARG            PIC X(5).
       WORKING-STORAGE SECTION.
       01  C-ST                 PIC XX.
       01  FLAGS.
           05  RAW-END          PIC X VALUE "N".
           05  Q-END            PIC X VALUE "N".
       01  LOADED               PIC 99 VALUE 0.
       01  REJECTED             PIC 99 VALUE 0.
       01  HITS                 PIC 99.
       PROCEDURE DIVISION.
       MAIN-LINE.
           OPEN INPUT RAW-FILE OUTPUT CATALOG.
           PERFORM UNTIL RAW-END = "Y"
               READ RAW-FILE INTO C-REC
                   AT END MOVE "Y" TO RAW-END
                   NOT AT END
                       WRITE C-REC
                           INVALID KEY ADD 1 TO REJECTED
                               DISPLAY "REJECTED " C-REC
                           NOT INVALID KEY ADD 1 TO LOADED
                       END-WRITE
               END-READ
           END-PERFORM.
           CLOSE RAW-FILE CATALOG.
           DISPLAY "LOADED " LOADED " REJECTED " REJECTED.
           OPEN INPUT CATALOG QUERIES.
           PERFORM UNTIL Q-END = "Y"
               READ QUERIES
                   AT END MOVE "Y" TO Q-END
                   NOT AT END PERFORM DO-QUERY
               END-READ
           END-PERFORM.
           CLOSE CATALOG QUERIES.
           STOP RUN.
       DO-QUERY.
           DISPLAY "QUERY " Q-KIND " " Q-ARG.
           MOVE 0 TO HITS.
           EVALUATE Q-KIND
               WHEN "C"
                   MOVE Q-ARG TO C-CODE
                   READ CATALOG
                       INVALID KEY DISPLAY "  NOT THERE"
                       NOT INVALID KEY DISPLAY "  " C-REC
                   END-READ
               WHEN "G"
                   MOVE Q-ARG TO C-GROUP
                   START CATALOG KEY = C-GROUP
                       INVALID KEY DISPLAY "  NO GROUP"
                       NOT INVALID KEY PERFORM LIST-GROUP
                   END-START
               WHEN "P"
                   MOVE Q-ARG(1:4) TO C-PRICE
                   START CATALOG KEY NOT < C-PRICE
                       INVALID KEY DISPLAY "  NONE SO DEAR"
                       NOT INVALID KEY PERFORM LIST-PRICE
                   END-START
           END-EVALUATE.
       LIST-GROUP.
           READ CATALOG NEXT AT END MOVE HIGH-VALUES TO C-GROUP
           END-READ.
           PERFORM UNTIL C-GROUP NOT = Q-ARG
               ADD 1 TO HITS
               DISPLAY "  " C-REC
               READ CATALOG NEXT AT END MOVE HIGH-VALUES TO C-GROUP
               END-READ
           END-PERFORM.
           DISPLAY "  HITS " HITS.
       LIST-PRICE.
           PERFORM UNTIL C-ST = "10"
               READ CATALOG NEXT
                   NOT AT END ADD 1 TO HITS DISPLAY "  " C-REC
               END-READ
           END-PERFORM.
           DISPLAY "  HITS " HITS.
