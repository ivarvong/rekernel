       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXDYN.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT BOOKS ASSIGN TO "books.idx"
               ORGANIZATION INDEXED
               ACCESS MODE DYNAMIC
               RECORD KEY IS ISBN
               FILE STATUS BS.
       DATA DIVISION.
       FILE SECTION.
       FD  BOOKS.
       01  BOOK.
           05  ISBN          PIC X(6).
           05  TITLE-X       PIC X(14).
           05  COPIES        PIC 99.
       WORKING-STORAGE SECTION.
       01  BS                PIC XX.
       01  SEED.
           05  FILLER        PIC X(22) VALUE "B00050COBOL PRIMER  04".
           05  FILLER        PIC X(22) VALUE "B00010ALGORITHMS    02".
           05  FILLER        PIC X(22) VALUE "B00070DATA FILES    11".
           05  FILLER        PIC X(22) VALUE "B00030BATCH JOBS    01".
           05  FILLER        PIC X(22) VALUE "B00090ZEN           07".
       01  SEED-T REDEFINES SEED.
           05  SEED-REC      PIC X(22) OCCURS 5 INDEXED BY SX.
       PROCEDURE DIVISION.
       MAIN SECTION.
       M-10.
           OPEN OUTPUT BOOKS.
           PERFORM VARYING SX FROM 1 BY 1 UNTIL SX > 5
               WRITE BOOK FROM SEED-REC(SX)
           END-PERFORM.
           CLOSE BOOKS.
       M-20.
           OPEN I-O BOOKS.
           MOVE "B00030" TO ISBN.
           READ BOOKS.
           DISPLAY "READ      " BOOK " " BS.
           READ BOOKS NEXT.
           DISPLAY "NEXT      " BOOK " " BS.
           ADD 10 TO COPIES.
           REWRITE BOOK.
           DISPLAY "REWRITE   " BS.
           MOVE "B00070" TO ISBN.
           DELETE BOOKS.
           DISPLAY "DELETE    " BS.
           READ BOOKS NEXT.
           DISPLAY "NEXT      " BOOK " " BS.
           READ BOOKS NEXT AT END DISPLAY "AT END    " BS.
       M-30.
           MOVE LOW-VALUES TO ISBN.
           START BOOKS KEY > ISBN.
           DISPLAY "START LOW " BS.
           PERFORM UNTIL BS = "10"
               READ BOOKS NEXT NOT AT END DISPLAY "LIST      " BOOK
               END-READ
           END-PERFORM.
           CLOSE BOOKS.
           STOP RUN.
