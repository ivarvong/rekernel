       IDENTIFICATION DIVISION.
       PROGRAM-ID. PHONEBK.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT PHONE-FILE ASSIGN TO "PHONE.idx"
               ORGANIZATION IS INDEXED
               ACCESS MODE IS DYNAMIC
               RECORD KEY IS PH-NUMBER
               ALTERNATE RECORD KEY IS PH-NAME WITH DUPLICATES
               FILE STATUS IS FILE-STAT.
           SELECT KEY-2-FILE ASSIGN TO "PHONE.idx.1"
               ORGANIZATION IS LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  KEY-2-FILE.
       01  KEY-2-REC               PIC X.
       FD  PHONE-FILE.
       01  PHONE-REC.
           05  PH-NUMBER           PIC 9(7).
           05  PH-NAME.
               10  PH-LAST         PIC X(10).
               10  PH-FIRST        PIC X(8).
           05  PH-TOWN             PIC X(10).
       WORKING-STORAGE SECTION.
       01  FILE-STAT               PIC XX.
       01  STARTERS.
           05  FILLER PIC X(35) VALUE "5551234SMITH     JOHN    ALBANY".
           05  FILLER PIC X(35) VALUE "5550001JONES     MARY    TROY".
           05  FILLER PIC X(35) VALUE "5559999SMITH     JOHN    UTICA".
           05  FILLER PIC X(35) VALUE "5554321ADAMS     PETER   TROY".
           05  FILLER PIC X(35) VALUE
               "5551234COPY      CAT     NOWHERE".
           05  FILLER PIC X(35) VALUE "5552222SMITHSON  ANN     ALBANY".
           05  FILLER PIC X(35) VALUE "5553333SMITH     ALICE   ROME".
       01  FILLER REDEFINES STARTERS.
           05  STARTER             PIC X(35) OCCURS 7.
       01  I                       PIC 9.
       01  LOOK-FOR                PIC X(10).
       01  LOOK-LEN                PIC 99.
       01  SEEN                    PIC 99.
       PROCEDURE DIVISION.
       DECLARATIVES.
       PHONE-ERRORS SECTION.
           USE AFTER STANDARD ERROR PROCEDURE ON PHONE-FILE.
       PE-1.
           DISPLAY "FILE ERROR " FILE-STAT.
       END DECLARATIVES.
       MAIN-WORK SECTION.
       MW-1.
           OPEN OUTPUT PHONE-FILE.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 7
               MOVE STARTER (I) TO PHONE-REC
               WRITE PHONE-REC
                   INVALID KEY DISPLAY "NOT ADDED " PHONE-REC " "
                       FILE-STAT
               END-WRITE
           END-PERFORM.
           CLOSE PHONE-FILE.
           OPEN I-O PHONE-FILE.
           MOVE "SMITH" TO LOOK-FOR.
           MOVE 5 TO LOOK-LEN.
           PERFORM BROWSE-NAME.
           MOVE "K" TO LOOK-FOR.
           MOVE 1 TO LOOK-LEN.
           PERFORM BROWSE-NAME.
           PERFORM BROWSE-NUMBERS.
           MOVE SPACES TO PHONE-REC.
           MOVE "JONES" TO PH-LAST.
           MOVE "MARY" TO PH-FIRST.
           READ PHONE-FILE KEY IS PH-NAME
               INVALID KEY DISPLAY "NO MARY JONES"
               NOT INVALID KEY
                   DISPLAY "MARY JONES IS AT " PH-NUMBER " " FILE-STAT
           END-READ.
           MOVE "SMITH" TO PH-LAST.
           REWRITE PHONE-REC.
           DISPLAY "MARRIED " FILE-STAT.
           MOVE 5559999 TO PH-NUMBER.
           DELETE PHONE-FILE.
           DISPLAY "DELETED " FILE-STAT.
           MOVE 5550000 TO PH-NUMBER.
           READ PHONE-FILE
               INVALID KEY DISPLAY "NO 5550000 " FILE-STAT
           END-READ.
           MOVE "SMITH" TO LOOK-FOR.
           MOVE 5 TO LOOK-LEN.
           PERFORM BROWSE-NAME.
           CLOSE PHONE-FILE.
           READ PHONE-FILE NEXT.
           DISPLAY "AFTER THE CLOSE " FILE-STAT.
      *    where the second key has a file of its own, empty it
           OPEN OUTPUT KEY-2-FILE.
           CLOSE KEY-2-FILE.
           STOP RUN.
       BROWSE-NAME SECTION.
       BN-1.
           DISPLAY "NAMES FROM " LOOK-FOR.
           MOVE 0 TO SEEN.
           MOVE LOOK-FOR TO PH-NAME.
           START PHONE-FILE KEY IS NOT LESS THAN PH-NAME
               INVALID KEY
                   DISPLAY "  NOBODY"
                   GO TO BN-9
           END-START.
       BN-2.
           READ PHONE-FILE NEXT RECORD AT END GO TO BN-9.
           IF PH-LAST (1:LOOK-LEN) = LOOK-FOR (1:LOOK-LEN)
               ADD 1 TO SEEN
               DISPLAY "  " PH-LAST PH-FIRST PH-NUMBER " " PH-TOWN
               GO TO BN-2.
       BN-9.
           DISPLAY "  SEEN " SEEN.
       BROWSE-NUMBERS SECTION.
       BU-1.
           DISPLAY "NUMBERS FROM 5552000".
           MOVE 5552000 TO PH-NUMBER.
           START PHONE-FILE KEY > PH-NUMBER.
           PERFORM UNTIL FILE-STAT NOT = "00"
               READ PHONE-FILE NEXT
                   AT END DISPLAY "  END " FILE-STAT
                   NOT AT END DISPLAY "  " PH-NUMBER " " PH-LAST
               END-READ
           END-PERFORM.
