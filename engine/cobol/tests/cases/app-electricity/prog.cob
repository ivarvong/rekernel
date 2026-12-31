000100 IDENTIFICATION DIVISION.                                         ELECTRIC
000200 PROGRAM-ID. ELECBILL.                                            ELECTRIC
000300 ENVIRONMENT DIVISION.                                            ELECTRIC
000400 INPUT-OUTPUT SECTION.                                            ELECTRIC
000500 FILE-CONTROL.                                                    ELECTRIC
000600     SELECT METER-FILE ASSIGN TO "METERS.DAT".                    ELECTRIC
000700     SELECT BILL-FILE  ASSIGN TO "BILLS.DAT".                     ELECTRIC
000800 DATA DIVISION.                                                   ELECTRIC
000900 FILE SECTION.                                                    ELECTRIC
001000 FD  METER-FILE                                                   ELECTRIC
001100     RECORD CONTAINS 30 CHARACTERS.                               ELECTRIC
001200 01  METER-REC.                                                   ELECTRIC
001300     05  MT-ACCOUNT          PIC 9(6).                            ELECTRIC
001400     05  MT-NAME             PIC X(12).                           ELECTRIC
001500     05  MT-TYPE             PIC X.                               ELECTRIC
001600         88  RESIDENTIAL     VALUE "R".                           ELECTRIC
001700         88  COMMERCIAL      VALUE "C".                           ELECTRIC
001800     05  MT-OLD              PIC 9(5).                            ELECTRIC
001900     05  MT-NEW              PIC 9(5).                            ELECTRIC
002000     05  MT-ESTIMATED        PIC X.                               ELECTRIC
002100 FD  BILL-FILE.                                                   ELECTRIC
002200 01  BILL-REC.                                                    ELECTRIC
002300     05  BL-ACCOUNT          PIC 9(6).                            ELECTRIC
002400     05  BL-KWH              PIC 9(5)     COMP-3.                 ELECTRIC
002500     05  BL-AMOUNT           PIC S9(5)V99 COMP-3.                 ELECTRIC
002600     05  BL-FLAG             PIC X.                               ELECTRIC
002700 WORKING-STORAGE SECTION.                                         ELECTRIC
002800     COPY "RATES.CPY".                                            ELECTRIC
002900 01  WS-EOF                  PIC 9 VALUE 0.                       ELECTRIC
003000 01  KWH-USED                PIC S9(6)    COMP-3.                 ELECTRIC
003100 01  KWH-REST                PIC S9(6)    COMP-3.                 ELECTRIC
003200 01  KWH-IN-TIER             PIC S9(6)    COMP-3.                 ELECTRIC
003300 01  AMOUNT                  PIC S9(6)V9(5) COMP-3.               ELECTRIC
003400 01  TIER-COST               PIC S9(6)V9(5) COMP-3.               ELECTRIC
003500 01  T                       PIC 9.                               ELECTRIC
003600 01  FUEL-ADJUST             PIC SV9(5)   VALUE -.00125.          ELECTRIC
003700 01  LINE-OUT.                                                    ELECTRIC
003800     05  LO-KWH              PIC ZZ,ZZ9.                          ELECTRIC
003900     05  FILLER              PIC X(5) VALUE " KWH ".              ELECTRIC
004000     05  LO-RATE             PIC .99999.                          ELECTRIC
004100     05  FILLER              PIC X VALUE SPACE.                   ELECTRIC
004200     05  LO-COST             PIC ZZ,ZZ9.99CR.                     ELECTRIC
004300 01  TOTALS-LINE.                                                 ELECTRIC
004400     05  TOTAL-KWH           PIC 9(7) VALUE 0.                    ELECTRIC
004500     05  TOTAL-AMT           PIC 9(7)V99 VALUE 0.                 ELECTRIC
004600 PROCEDURE DIVISION.                                              ELECTRIC
004700 0000-MAIN.                                                       ELECTRIC
004800     OPEN INPUT METER-FILE.                                       ELECTRIC
004900     OPEN OUTPUT BILL-FILE.                                       ELECTRIC
005000     READ METER-FILE AT END MOVE 1 TO WS-EOF.                     ELECTRIC
005100     PERFORM 1000-BILL UNTIL WS-EOF = 1.                          ELECTRIC
005200     CLOSE METER-FILE BILL-FILE.                                  ELECTRIC
005300     DISPLAY "TOTAL KWH " TOTAL-KWH " AMOUNT " TOTAL-AMT.         ELECTRIC
005400     PERFORM 5000-READ-BACK.                                      ELECTRIC
005500     STOP RUN.                                                    ELECTRIC
005600 1000-BILL.                                                       ELECTRIC
005700     DISPLAY MT-ACCOUNT " " MT-NAME " " MT-TYPE.                  ELECTRIC
005800     IF MT-NEW < MT-OLD                                           ELECTRIC
005900         COMPUTE KWH-USED = 100000 - MT-OLD + MT-NEW              ELECTRIC
006000         DISPLAY "  METER ROLLED OVER"                            ELECTRIC
006100     ELSE                                                         ELECTRIC
006200         SUBTRACT MT-OLD FROM MT-NEW GIVING KWH-USED.             ELECTRIC
006300     MOVE KWH-USED TO KWH-REST.                                   ELECTRIC
006400     MOVE ZERO TO AMOUNT.                                         ELECTRIC
006500     EVALUATE TRUE                                                ELECTRIC
006600         WHEN RESIDENTIAL PERFORM 2000-TIERS THRU 2000-EXIT       ELECTRIC
006700             VARYING T FROM 1 BY 1 UNTIL T > 4 OR KWH-REST = 0    ELECTRIC
006800         WHEN COMMERCIAL PERFORM 3000-FLAT                        ELECTRIC
006900         WHEN OTHER DISPLAY "  UNKNOWN TYPE"                      ELECTRIC
007000     END-EVALUATE.                                                ELECTRIC
007100     COMPUTE TIER-COST = KWH-USED * FUEL-ADJUST.                  ELECTRIC
007200     ADD TIER-COST TO AMOUNT.                                     ELECTRIC
007300     MOVE TIER-COST TO LO-COST.                                   ELECTRIC
007400     DISPLAY "  FUEL ADJUSTMENT   " LO-COST.                      ELECTRIC
007500     IF AMOUNT < MINIMUM-CHARGE                                   ELECTRIC
007600         MOVE MINIMUM-CHARGE TO AMOUNT                            ELECTRIC
007700         DISPLAY "  MINIMUM CHARGE".                              ELECTRIC
007800     MOVE MT-ACCOUNT TO BL-ACCOUNT.                               ELECTRIC
007900     MOVE KWH-USED TO BL-KWH.                                     ELECTRIC
008000     COMPUTE BL-AMOUNT ROUNDED = AMOUNT.                          ELECTRIC
008100     MOVE MT-ESTIMATED TO BL-FLAG.                                ELECTRIC
008200     WRITE BILL-REC.                                              ELECTRIC
008300     MOVE BL-AMOUNT TO LO-COST.                                   ELECTRIC
008400     DISPLAY "  PAY               " LO-COST.                      ELECTRIC
008500     ADD KWH-USED TO TOTAL-KWH.                                   ELECTRIC
008600     ADD BL-AMOUNT TO TOTAL-AMT.                                  ELECTRIC
008700     READ METER-FILE AT END MOVE 1 TO WS-EOF.                     ELECTRIC
008800 2000-TIERS.                                                      ELECTRIC
008900     MOVE TIER-SIZE (T) TO KWH-IN-TIER.                           ELECTRIC
009000     IF KWH-REST < KWH-IN-TIER MOVE KWH-REST TO KWH-IN-TIER.      ELECTRIC
009100     SUBTRACT KWH-IN-TIER FROM KWH-REST.                          ELECTRIC
009200     MULTIPLY KWH-IN-TIER BY TIER-RATE (T) GIVING TIER-COST.      ELECTRIC
009300     ADD TIER-COST TO AMOUNT.                                     ELECTRIC
009400     MOVE KWH-IN-TIER TO LO-KWH.                                  ELECTRIC
009500     MOVE TIER-RATE (T) TO LO-RATE.                               ELECTRIC
009600     MOVE TIER-COST TO LO-COST.                                   ELECTRIC
009700     DISPLAY "  " LINE-OUT.                                       ELECTRIC
009800 2000-EXIT.                                                       ELECTRIC
009900     EXIT.                                                        ELECTRIC
010000 3000-FLAT.                                                       ELECTRIC
010100     COMPUTE AMOUNT = COMMERCIAL-FIXED + KWH-USED *               ELECTRIC
010200         COMMERCIAL-RATE.                                         ELECTRIC
010300     MOVE KWH-USED TO LO-KWH.                                     ELECTRIC
010400     MOVE COMMERCIAL-RATE TO LO-RATE.                             ELECTRIC
010500     MOVE AMOUNT TO LO-COST.                                      ELECTRIC
010600     DISPLAY "  " LINE-OUT.                                       ELECTRIC
010700 5000-READ-BACK.                                                  ELECTRIC
010800     OPEN INPUT BILL-FILE.                                        ELECTRIC
010900     MOVE 0 TO WS-EOF.                                            ELECTRIC
011000     PERFORM UNTIL WS-EOF = 1                                     ELECTRIC
011100         READ BILL-FILE                                           ELECTRIC
011200             AT END MOVE 1 TO WS-EOF                              ELECTRIC
011300             NOT AT END                                           ELECTRIC
011400                 DISPLAY BL-ACCOUNT " " BL-KWH " " BL-AMOUNT      ELECTRIC
011500                     " " BL-FLAG                                  ELECTRIC
011600         END-READ                                                 ELECTRIC
011700     END-PERFORM.                                                 ELECTRIC
011800     CLOSE BILL-FILE.                                             ELECTRIC
