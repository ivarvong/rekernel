000100 IDENTIFICATION DIVISION.                                         VALIDATE
000200 PROGRAM-ID. ORDEDIT.                                             VALIDATE
000300 ENVIRONMENT DIVISION.                                            VALIDATE
000400 INPUT-OUTPUT SECTION.                                            VALIDATE
000500 FILE-CONTROL.                                                    VALIDATE
000600     SELECT ORDER-IN  ASSIGN TO "ORDERS.IN"                       VALIDATE
000700         ORGANIZATION IS LINE SEQUENTIAL.                         VALIDATE
000800     SELECT GOOD-OUT  ASSIGN TO "ORDERS.OK"                       VALIDATE
000900         ORGANIZATION IS LINE SEQUENTIAL.                         VALIDATE
001000 DATA DIVISION.                                                   VALIDATE
001100 FILE SECTION.                                                    VALIDATE
001200 FD  ORDER-IN.                                                    VALIDATE
001300 01  ORDER-REC.                                                   VALIDATE
001400     05  O-NUMBER            PIC X(5).                            VALIDATE
001500     05  O-NUMBER-N REDEFINES O-NUMBER PIC 9(5).                  VALIDATE
001600     05  O-DATE.                                                  VALIDATE
001700         10  O-YY            PIC 9(4).                            VALIDATE
001800         10  O-MM            PIC 99.                              VALIDATE
001900         10  O-DD            PIC 99.                              VALIDATE
002000     05  O-STATE             PIC XX.                              VALIDATE
002100         88  VALID-STATE     VALUES "NY" "NJ" "CT" "PA" "MA".     VALIDATE
002200     05  O-CUSTOMER          PIC X(12).                           VALIDATE
002300     05  O-QTY               PIC 9(3).                            VALIDATE
002400     05  O-PRICE             PIC 9(4)V99.                         VALIDATE
002500     05  O-TERMS             PIC X.                               VALIDATE
002600         88  VALID-TERMS     VALUES "A" THRU "D" "N".             VALIDATE
002700 FD  GOOD-OUT.                                                    VALIDATE
002800 01  GOOD-REC                PIC X(37).                           VALIDATE
002900 WORKING-STORAGE SECTION.                                         VALIDATE
003000 01  END-SW                  PIC X VALUE "N".                     VALIDATE
003100     88  END-OF-ORDERS       VALUE "Y".                           VALIDATE
003200 01  DAYS-TABLE              PIC X(24)                            VALIDATE
003300         VALUE "312831303130313130313031".                        VALIDATE
003400 01  FILLER REDEFINES DAYS-TABLE.                                 VALIDATE
003500     05  DAYS-IN             PIC 99 OCCURS 12.                    VALIDATE
003600 01  MAX-DAY                 PIC 99.                              VALIDATE
003700 01  QUOTIENT                PIC 9(4).                            VALIDATE
003800 01  REM-4                   PIC 9(3).                            VALIDATE
003900 01  REM-100                 PIC 9(3).                            VALIDATE
004000 01  REM-400                 PIC 9(3).                            VALIDATE
004100 01  LAST-NUMBER             PIC 9(5) VALUE 0.                    VALIDATE
004200 01  ERROR-TABLE-VALUES.                                          VALIDATE
004300     05  FILLER PIC X(26) VALUE "E1ORDER NUMBER NOT NUMERIC".     VALIDATE
004400     05  FILLER PIC X(26) VALUE "E2OUT OF SEQUENCE".              VALIDATE
004500     05  FILLER PIC X(26) VALUE "E3DATE IS INVALID".              VALIDATE
004600     05  FILLER PIC X(26) VALUE "E4STATE NOT SERVED".             VALIDATE
004700     05  FILLER PIC X(26) VALUE "E5CUSTOMER NAME".                VALIDATE
004800     05  FILLER PIC X(26) VALUE "E6QUANTITY".                     VALIDATE
004900     05  FILLER PIC X(26) VALUE "E7PRICE".                        VALIDATE
005000     05  FILLER PIC X(26) VALUE "E8TERMS CODE".                   VALIDATE
005100     05  FILLER PIC X(26) VALUE "E9ORDER OVER LIMIT".             VALIDATE
005200 01  ERROR-TABLE REDEFINES ERROR-TABLE-VALUES.                    VALIDATE
005300     05  ERROR-ENTRY         OCCURS 9.                            VALIDATE
005400         10  ERR-CODE        PIC XX.                              VALIDATE
005500         10  ERR-TEXT        PIC X(24).                           VALIDATE
005600 01  ERROR-COUNTS.                                                VALIDATE
005700     05  ERR-COUNT           PIC 9(3) OCCURS 9 VALUE 0.           VALIDATE
005800 01  ERROR-FLAGS.                                                 VALIDATE
005900     05  ERR-FLAG            PIC X OCCURS 9.                      VALIDATE
006000 01  E                       PIC 99.                              VALIDATE
006100 01  GOOD-COUNT              PIC 9(3) VALUE 0.                    VALIDATE
006200 01  BAD-COUNT               PIC 9(3) VALUE 0.                    VALIDATE
006300 01  GOOD-AMOUNT             PIC 9(7)V99 VALUE 0.                 VALIDATE
006400 01  ORDER-AMOUNT            PIC 9(7)V99.                         VALIDATE
006500 01  AMOUNT-OUT              PIC $$,$$$,$$9.99.                   VALIDATE
006600 PROCEDURE DIVISION.                                              VALIDATE
006700 0000-MAIN.                                                       VALIDATE
006800     OPEN INPUT ORDER-IN OUTPUT GOOD-OUT.                         VALIDATE
006900     READ ORDER-IN AT END SET END-OF-ORDERS TO TRUE.              VALIDATE
007000     PERFORM 1000-EDIT UNTIL END-OF-ORDERS.                       VALIDATE
007100     CLOSE ORDER-IN GOOD-OUT.                                     VALIDATE
007200     DISPLAY "GOOD " GOOD-COUNT " BAD " BAD-COUNT.                VALIDATE
007300     MOVE GOOD-AMOUNT TO AMOUNT-OUT.                              VALIDATE
007400     DISPLAY "VALUE OF GOOD ORDERS " AMOUNT-OUT.                  VALIDATE
007500     PERFORM VARYING E FROM 1 BY 1 UNTIL E > 9                    VALIDATE
007600         IF ERR-COUNT (E) > 0                                     VALIDATE
007700             DISPLAY ERR-CODE (E) " " ERR-TEXT (E) ERR-COUNT (E)  VALIDATE
007800         END-IF                                                   VALIDATE
007900     END-PERFORM.                                                 VALIDATE
008000     STOP RUN.                                                    VALIDATE
008100 1000-EDIT.                                                       VALIDATE
008200     MOVE SPACES TO ERROR-FLAGS.                                  VALIDATE
008300     IF O-NUMBER NOT NUMERIC                                      VALIDATE
008400         MOVE "X" TO ERR-FLAG (1)                                 VALIDATE
008500     ELSE                                                         VALIDATE
008600         IF O-NUMBER-N NOT > LAST-NUMBER                          VALIDATE
008700             MOVE "X" TO ERR-FLAG (2)                             VALIDATE
008800         ELSE                                                     VALIDATE
008900             MOVE O-NUMBER-N TO LAST-NUMBER.                      VALIDATE
009000     PERFORM 2000-EDIT-DATE THRU 2000-EXIT.                       VALIDATE
009100     IF NOT VALID-STATE MOVE "X" TO ERR-FLAG (4).                 VALIDATE
009200     IF O-CUSTOMER (1:1) = SPACE OR O-CUSTOMER NOT ALPHABETIC     VALIDATE
009300         MOVE "X" TO ERR-FLAG (5).                                VALIDATE
009400     IF O-QTY NOT NUMERIC OR O-QTY = ZERO                         VALIDATE
009500         MOVE "X" TO ERR-FLAG (6).                                VALIDATE
009600     IF O-PRICE NOT NUMERIC                                       VALIDATE
009700         MOVE "X" TO ERR-FLAG (7).                                VALIDATE
009800     IF NOT VALID-TERMS                                           VALIDATE
009900         MOVE "X" TO ERR-FLAG (8).                                VALIDATE
010000     MOVE ZERO TO ORDER-AMOUNT.                                   VALIDATE
010100     IF ERR-FLAG (6) = SPACE AND ERR-FLAG (7) = SPACE             VALIDATE
010200         MULTIPLY O-QTY BY O-PRICE GIVING ORDER-AMOUNT            VALIDATE
010300         IF ORDER-AMOUNT > 5000 AND O-TERMS NOT = "A"             VALIDATE
010400             MOVE "X" TO ERR-FLAG (9).                            VALIDATE
010500     IF ERROR-FLAGS = SPACES                                      VALIDATE
010600         WRITE GOOD-REC FROM ORDER-REC                            VALIDATE
010700         ADD 1 TO GOOD-COUNT                                      VALIDATE
010800         ADD ORDER-AMOUNT TO GOOD-AMOUNT                          VALIDATE
010900     ELSE                                                         VALIDATE
011000         ADD 1 TO BAD-COUNT                                       VALIDATE
011100         DISPLAY "ORDER " O-NUMBER ":"                            VALIDATE
011200         PERFORM 3000-LIST-ERRORS VARYING E FROM 1 BY 1 UNTIL E > VALIDATE
011300             9.                                                   VALIDATE
011400     READ ORDER-IN AT END SET END-OF-ORDERS TO TRUE.              VALIDATE
011500 2000-EDIT-DATE.                                                  VALIDATE
011600     IF O-DATE NOT NUMERIC GO TO 2000-BAD.                        VALIDATE
011700     IF O-MM < 1 OR > 12 GO TO 2000-BAD.                          VALIDATE
011800     MOVE DAYS-IN (O-MM) TO MAX-DAY.                              VALIDATE
011900     DIVIDE O-YY BY 4 GIVING QUOTIENT REMAINDER REM-4.            VALIDATE
012000     DIVIDE O-YY BY 100 GIVING QUOTIENT REMAINDER REM-100.        VALIDATE
012100     DIVIDE O-YY BY 400 GIVING QUOTIENT REMAINDER REM-400.        VALIDATE
012200     IF O-MM = 2                                                  VALIDATE
012300         IF (REM-4 = 0 AND REM-100 NOT = 0) OR REM-400 = 0        VALIDATE
012400             MOVE 29 TO MAX-DAY.                                  VALIDATE
012500     IF O-DD > 0 AND NOT > MAX-DAY GO TO 2000-EXIT.               VALIDATE
012600 2000-BAD.                                                        VALIDATE
012700     MOVE "X" TO ERR-FLAG (3).                                    VALIDATE
012800 2000-EXIT.                                                       VALIDATE
012900     EXIT.                                                        VALIDATE
013000 3000-LIST-ERRORS.                                                VALIDATE
013100     IF ERR-FLAG (E) = "X"                                        VALIDATE
013200         ADD 1 TO ERR-COUNT (E)                                   VALIDATE
013300         DISPLAY "   " ERR-CODE (E) " " ERR-TEXT (E).             VALIDATE
