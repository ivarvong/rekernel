       IDENTIFICATION DIVISION.
       PROGRAM-ID. RELHASH.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT STORE-FILE ASSIGN TO "store.rel"
               ORGANIZATION IS RELATIVE
               ACCESS MODE IS DYNAMIC
               RELATIVE KEY IS SLOT-NO
               FILE STATUS IS STORE-STATUS.
       DATA DIVISION.
       FILE SECTION.
       FD  STORE-FILE.
       01  STORE-REC.
           05  SR-FLAG             PIC X.
               88  SR-DELETED      VALUE "D".
               88  SR-LIVE         VALUE "L".
           05  SR-KEY              PIC 9(5).
           05  SR-NAME             PIC X(14).
       WORKING-STORAGE SECTION.
       77  SLOT-NO                 PIC 9(4).
       77  STORE-STATUS            PIC XX.
       77  SLOTS                   PIC 99 VALUE 11.
       77  TRIES                   PIC 99.
       77  REUSE-SLOT              PIC 9(4).
       77  WANTED                  PIC 9(5).
       77  RESULT                  PIC X.
           88  IS-THERE            VALUE "Y".
           88  NOT-THERE           VALUE "N".
       77  T                       PIC 99.
       01  ACTIONS.
           05  FILLER PIC X(20) VALUE "A00015FIFTEEN".
           05  FILLER PIC X(20) VALUE "A00026TWENTY SIX".
           05  FILLER PIC X(20) VALUE "A00037THIRTY SEVEN".
           05  FILLER PIC X(20) VALUE "A00015AGAIN".
           05  FILLER PIC X(20) VALUE "A00010TEN".
           05  FILLER PIC X(20) VALUE "A00021TWENTY ONE".
           05  FILLER PIC X(20) VALUE "F00037".
           05  FILLER PIC X(20) VALUE "F00048".
           05  FILLER PIC X(20) VALUE "D00026".
           05  FILLER PIC X(20) VALUE "F00037".
           05  FILLER PIC X(20) VALUE "A00048FORTY EIGHT".
           05  FILLER PIC X(20) VALUE "D00099".
           05  FILLER PIC X(20) VALUE "F00021".
       01  FILLER REDEFINES ACTIONS.
           05  ACT OCCURS 13.
               10  ACT-CODE        PIC X.
               10  ACT-KEY         PIC 9(5).
               10  ACT-NAME        PIC X(14).
       PROCEDURE DIVISION.
       MAIN-LINE.
           OPEN OUTPUT STORE-FILE.
           CLOSE STORE-FILE.
           OPEN I-O STORE-FILE.
           DISPLAY "OPEN " STORE-STATUS.
           PERFORM DO-ACTION VARYING T FROM 1 BY 1 UNTIL T > 13.
           PERFORM DUMP-FILE THRU DUMP-EXIT.
           CLOSE STORE-FILE.
           STOP RUN.
       DO-ACTION.
           MOVE ACT-KEY (T) TO WANTED.
           PERFORM LOOK-UP THRU LOOK-UP-EXIT.
           EVALUATE ACT-CODE (T) ALSO TRUE
               WHEN "A" ALSO IS-THERE
                   DISPLAY WANTED " IS A DUPLICATE OF " SR-NAME
               WHEN "A" ALSO NOT-THERE
                   PERFORM ADD-RECORD
               WHEN "F" ALSO IS-THERE
                   DISPLAY WANTED " FOUND " SR-NAME " SLOT " SLOT-NO
                       " TRIES " TRIES
               WHEN "D" ALSO IS-THERE
                   SET SR-DELETED TO TRUE
                   REWRITE STORE-REC
                   DISPLAY WANTED " DELETED, STATUS " STORE-STATUS
               WHEN ANY ALSO NOT-THERE
                   DISPLAY WANTED " NOT THERE, TRIES " TRIES
           END-EVALUATE.
       LOOK-UP.
           MOVE 0 TO TRIES REUSE-SLOT.
           SET NOT-THERE TO TRUE.
           COMPUTE SLOT-NO = FUNCTION REM (WANTED, SLOTS) + 1.
       LOOK-NEXT.
           ADD 1 TO TRIES.
           IF TRIES > SLOTS GO TO LOOK-UP-EXIT.
           READ STORE-FILE RECORD
               INVALID KEY
                   IF REUSE-SLOT = 0 MOVE SLOT-NO TO REUSE-SLOT END-IF
                   GO TO LOOK-UP-EXIT
           END-READ.
           IF SR-LIVE AND SR-KEY = WANTED
               SET IS-THERE TO TRUE
               GO TO LOOK-UP-EXIT.
           IF SR-DELETED AND REUSE-SLOT = 0 MOVE SLOT-NO TO REUSE-SLOT.
           ADD 1 TO SLOT-NO.
           IF SLOT-NO > SLOTS MOVE 1 TO SLOT-NO.
           GO TO LOOK-NEXT.
       LOOK-UP-EXIT.
           EXIT.
       ADD-RECORD.
           MOVE REUSE-SLOT TO SLOT-NO.
           SET SR-LIVE TO TRUE.
           MOVE WANTED TO SR-KEY.
           MOVE ACT-NAME (T) TO SR-NAME.
           WRITE STORE-REC
               INVALID KEY
                   REWRITE STORE-REC
                   DISPLAY "  SLOT " SLOT-NO " USED AGAIN, "
                       STORE-STATUS
           END-WRITE.
           DISPLAY WANTED " ADDED IN SLOT " SLOT-NO " TRIES " TRIES.
       DUMP-FILE.
           MOVE 1 TO SLOT-NO.
           START STORE-FILE KEY NOT < SLOT-NO
               INVALID KEY DISPLAY "EMPTY" GO TO DUMP-EXIT.
       DUMP-NEXT.
           READ STORE-FILE NEXT AT END GO TO DUMP-EXIT.
           DISPLAY SLOT-NO " " SR-FLAG " " SR-KEY " " SR-NAME.
           GO TO DUMP-NEXT.
       DUMP-EXIT.
           EXIT.
