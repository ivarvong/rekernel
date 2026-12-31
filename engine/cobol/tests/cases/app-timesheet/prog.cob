000100 IDENTIFICATION DIVISION.                                         TIMESHEE
000200 PROGRAM-ID. TIMECARD.                                            TIMESHEE
000300 ENVIRONMENT DIVISION.                                            TIMESHEE
000400 INPUT-OUTPUT SECTION.                                            TIMESHEE
000500 FILE-CONTROL.                                                    TIMESHEE
000600     SELECT PUNCH-FILE ASSIGN TO "PUNCH.DAT"                      TIMESHEE
000700         ORGANIZATION IS SEQUENTIAL.                              TIMESHEE
000800 DATA DIVISION.                                                   TIMESHEE
000900 FILE SECTION.                                                    TIMESHEE
001000 FD  PUNCH-FILE                                                   TIMESHEE
001100     BLOCK CONTAINS 10 RECORDS                                    TIMESHEE
001200     RECORD CONTAINS 14 CHARACTERS                                TIMESHEE
001300     LABEL RECORDS STANDARD                                       TIMESHEE
001400     DATA RECORD IS PUNCH-REC.                                    TIMESHEE
001500 01  PUNCH-REC.                                                   TIMESHEE
001600     02  PU-EMP              PIC 9(4).                            TIMESHEE
001700     02  PU-DAY              PIC 9.                               TIMESHEE
001800     02  PU-IN               PIC 9(4).                            TIMESHEE
001900     02  PU-IN-R REDEFINES PU-IN.                                 TIMESHEE
002000         03  PU-IN-H         PIC 99.                              TIMESHEE
002100         03  PU-IN-M         PIC 99.                              TIMESHEE
002200     02  PU-OUT              PIC 9(4).                            TIMESHEE
002300     02  PU-OUT-R REDEFINES PU-OUT.                               TIMESHEE
002400         03  PU-OUT-H        PIC 99.                              TIMESHEE
002500         03  PU-OUT-M        PIC 99.                              TIMESHEE
002600     02  PU-LUNCH            PIC X.                               TIMESHEE
002700 WORKING-STORAGE SECTION.                                         TIMESHEE
002800 77  SW-EOF                  PIC X VALUE "0".                     TIMESHEE
002900 77  HOLD-EMP                PIC 9(4).                            TIMESHEE
003000 77  MIN-IN                  PIC S9(5) COMP-3.                    TIMESHEE
003100 77  MIN-OUT                 PIC S9(5) COMP-3.                    TIMESHEE
003200 77  WORKED                  PIC S9(5) COMP-3.                    TIMESHEE
003300 77  QUARTERS                PIC S9(5) COMP-3.                    TIMESHEE
003400 77  ODD-MINUTES             PIC S9(5) COMP-3.                    TIMESHEE
003500 77  HOURS-TODAY             PIC S9(3)V99 COMP-3.                 TIMESHEE
003600 77  WEEK-HOURS              PIC S9(3)V99 COMP-3 VALUE +0.        TIMESHEE
003700 77  REG-HOURS               PIC S9(3)V99 COMP-3.                 TIMESHEE
003800 77  OT-HOURS                PIC S9(3)V99 COMP-3.                 TIMESHEE
003900 77  ALL-REG                 PIC S9(5)V99 COMP-3 VALUE +0.        TIMESHEE
004000 77  ALL-OT                  PIC S9(5)V99 COMP-3 VALUE +0.        TIMESHEE
004100 77  MISSED                  PIC S9(3) COMP-3 VALUE +0.           TIMESHEE
004200 01  DAY-LETTERS             PIC X(7) VALUE "MTWTFSS".            TIMESHEE
004300 01  DAY-LETTER-T REDEFINES DAY-LETTERS.                          TIMESHEE
004400     02  DAY-LETTER          PIC X OCCURS 7 TIMES.                TIMESHEE
004500 01  WEEK-LINE.                                                   TIMESHEE
004600     02  WL-EMP              PIC ZZZ9.                            TIMESHEE
004700     02  WL-DAY OCCURS 7 TIMES.                                   TIMESHEE
004800         03  WL-LETTER       PIC BX.                              TIMESHEE
004900         03  WL-HOURS        PIC Z9.99.                           TIMESHEE
005000     02  WL-REG              PIC BZZ9.99.                         TIMESHEE
005100     02  WL-OT               PIC BZZ9.99 BLANK WHEN ZERO.         TIMESHEE
005200 01  DAY-HOURS-TABLE.                                             TIMESHEE
005300     02  DAY-HOURS           PIC S9(3)V99 COMP-3 OCCURS 7 TIMES.  TIMESHEE
005400 77  D                       PIC S9(3) COMP-3.                    TIMESHEE
005500 01  TOTAL-OUT               PIC ZZ,ZZ9.99.                       TIMESHEE
005600 PROCEDURE DIVISION.                                              TIMESHEE
005700 0000-HOUSEKEEPING.                                               TIMESHEE
005800     OPEN INPUT PUNCH-FILE.                                       TIMESHEE
005900     READ PUNCH-FILE AT END MOVE "1" TO SW-EOF.                   TIMESHEE
006000     IF SW-EOF = "1" DISPLAY "NO CARDS" GO TO 9999-EOJ.           TIMESHEE
006100 0100-NEW-EMPLOYEE.                                               TIMESHEE
006200     MOVE PU-EMP TO HOLD-EMP.                                     TIMESHEE
006300     PERFORM 0800-CLEAR-DAY THRU 0800-EXIT                        TIMESHEE
006400         VARYING D FROM 1 BY 1 UNTIL D > 7.                       TIMESHEE
006500     MOVE ZERO TO WEEK-HOURS.                                     TIMESHEE
006600 0200-CARD.                                                       TIMESHEE
006700     IF PU-IN NOT NUMERIC OR PU-OUT NOT NUMERIC                   TIMESHEE
006800         DISPLAY "MISSED PUNCH " PU-EMP " DAY " PU-DAY            TIMESHEE
006900             " IN " PU-IN " OUT " PU-OUT                          TIMESHEE
007000         ADD 1 TO MISSED                                          TIMESHEE
007100         GO TO 0300-NEXT-CARD.                                    TIMESHEE
007200     COMPUTE MIN-IN = PU-IN-H * 60 + PU-IN-M.                     TIMESHEE
007300     COMPUTE MIN-OUT = PU-OUT-H * 60 + PU-OUT-M.                  TIMESHEE
007400     IF MIN-OUT < MIN-IN ADD 1440 TO MIN-OUT.                     TIMESHEE
007500     SUBTRACT MIN-IN FROM MIN-OUT GIVING WORKED.                  TIMESHEE
007600     IF PU-LUNCH = "Y" AND WORKED > 300                           TIMESHEE
007700         SUBTRACT 30 FROM WORKED.                                 TIMESHEE
007800*    SEVEN MINUTES DOWN, EIGHT MINUTES UP                         TIMESHEE
007900     DIVIDE WORKED BY 15 GIVING QUARTERS REMAINDER ODD-MINUTES.   TIMESHEE
008000     IF ODD-MINUTES > 7 ADD 1 TO QUARTERS.                        TIMESHEE
008100     MULTIPLY QUARTERS BY .25 GIVING HOURS-TODAY.                 TIMESHEE
008200     ADD HOURS-TODAY TO DAY-HOURS (PU-DAY) WEEK-HOURS.            TIMESHEE
008300 0300-NEXT-CARD.                                                  TIMESHEE
008400     READ PUNCH-FILE AT END MOVE "1" TO SW-EOF.                   TIMESHEE
008500     IF SW-EOF = "0" AND PU-EMP = HOLD-EMP GO TO 0200-CARD.       TIMESHEE
008600     PERFORM 0500-PRINT-WEEK THRU 0500-EXIT.                      TIMESHEE
008700     IF SW-EOF = "0" GO TO 0100-NEW-EMPLOYEE.                     TIMESHEE
008800     MOVE ALL-REG TO TOTAL-OUT.                                   TIMESHEE
008900     DISPLAY "REGULAR  " TOTAL-OUT.                               TIMESHEE
009000     MOVE ALL-OT TO TOTAL-OUT.                                    TIMESHEE
009100     DISPLAY "OVERTIME " TOTAL-OUT.                               TIMESHEE
009200     DISPLAY "MISSED PUNCHES " MISSED.                            TIMESHEE
009300     GO TO 9999-EOJ.                                              TIMESHEE
009400 0500-PRINT-WEEK.                                                 TIMESHEE
009500     MOVE WEEK-HOURS TO REG-HOURS.                                TIMESHEE
009600     MOVE ZERO TO OT-HOURS.                                       TIMESHEE
009700     IF WEEK-HOURS > 40                                           TIMESHEE
009800         MOVE 40 TO REG-HOURS                                     TIMESHEE
009900         SUBTRACT 40 FROM WEEK-HOURS GIVING OT-HOURS.             TIMESHEE
010000     MOVE SPACES TO WEEK-LINE.                                    TIMESHEE
010100     MOVE HOLD-EMP TO WL-EMP.                                     TIMESHEE
010200     PERFORM 0600-MOVE-DAY VARYING D FROM 1 BY 1 UNTIL D > 7.     TIMESHEE
010300     MOVE REG-HOURS TO WL-REG.                                    TIMESHEE
010400     MOVE OT-HOURS TO WL-OT.                                      TIMESHEE
010500     DISPLAY WEEK-LINE.                                           TIMESHEE
010600     ADD REG-HOURS TO ALL-REG.                                    TIMESHEE
010700     ADD OT-HOURS TO ALL-OT.                                      TIMESHEE
010800 0500-EXIT.                                                       TIMESHEE
010900     EXIT.                                                        TIMESHEE
011000 0600-MOVE-DAY.                                                   TIMESHEE
011100     IF DAY-HOURS (D) NOT = ZERO                                  TIMESHEE
011200         MOVE DAY-LETTER (D) TO WL-LETTER (D)                     TIMESHEE
011300         MOVE DAY-HOURS (D) TO WL-HOURS (D).                      TIMESHEE
011400 0800-CLEAR-DAY.                                                  TIMESHEE
011500     MOVE ZERO TO DAY-HOURS (D).                                  TIMESHEE
011600 0800-EXIT.                                                       TIMESHEE
011700     EXIT.                                                        TIMESHEE
011800 9999-EOJ.                                                        TIMESHEE
011900     CLOSE PUNCH-FILE.                                            TIMESHEE
012000     STOP RUN.                                                    TIMESHEE
