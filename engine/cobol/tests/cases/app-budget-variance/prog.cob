000100 IDENTIFICATION DIVISION.                                         BUDGETV
000200 PROGRAM-ID. BUDGVAR.                                             BUDGETV
000300 ENVIRONMENT DIVISION.                                            BUDGETV
000400 INPUT-OUTPUT SECTION.                                            BUDGETV
000500 FILE-CONTROL.                                                    BUDGETV
000600     SELECT BUDGET-FILE ASSIGN TO "BUDGET.DAT".                   BUDGETV
000700 DATA DIVISION.                                                   BUDGETV
000800 FILE SECTION.                                                    BUDGETV
000900 FD  BUDGET-FILE.                                                 BUDGETV
001000 01  BUDGET-REC.                                                  BUDGETV
001100     05  BR-DEPT             PIC 9(2).                            BUDGETV
001200     05  BR-ACCOUNT          PIC X(12).                           BUDGETV
001300     05  BUDGET              PIC S9(7) SIGN LEADING SEPARATE.     BUDGETV
001400     05  ACTUAL              PIC S9(7)V99 SIGN LEADING SEPARATE.  BUDGETV
001500 WORKING-STORAGE SECTION.                                         BUDGETV
001600 77  EOF-FLAG                PIC X   VALUE "0".                   BUDGETV
001700 77  LAST-DEPT               PIC 9(2) VALUE 0.                    BUDGETV
001800 77  PCT                     PIC S9(3)V9.                         BUDGETV
001900 77  PCT-ERROR               PIC X.                               BUDGETV
002000 01  DEPT-TOTALS.                                                 BUDGETV
002100     05  BUDGET              PIC S9(9)      COMP-3.               BUDGETV
002200     05  ACTUAL              PIC S9(9)V99   COMP-3.               BUDGETV
002300     05  VARIANCE            PIC S9(9)V99   COMP-3.               BUDGETV
002400 01  LINE-AMOUNTS.                                                BUDGETV
002500     05  BUDGET              PIC S9(9)      COMP-3.               BUDGETV
002600     05  ACTUAL              PIC S9(9)V99   COMP-3.               BUDGETV
002700     05  VARIANCE            PIC S9(9)V99   COMP-3.               BUDGETV
002800 01  COMPANY-TOTALS.                                              BUDGETV
002900     05  BUDGET              PIC S9(9)      COMP-3 VALUE 0.       BUDGETV
003000     05  ACTUAL              PIC S9(9)V99   COMP-3 VALUE 0.       BUDGETV
003100     05  VARIANCE            PIC S9(9)V99   COMP-3 VALUE 0.       BUDGETV
003200 01  PRINT-LINE.                                                  BUDGETV
003300     05  PL-NAME             PIC X(14).                           BUDGETV
003400     05  BUDGET              PIC ZZ,ZZZ,ZZ9-.                     BUDGETV
003500     05  FILLER              PIC X VALUE SPACE.                   BUDGETV
003600     05  ACTUAL              PIC ZZ,ZZZ,ZZ9.99-.                  BUDGETV
003700     05  FILLER              PIC X VALUE SPACE.                   BUDGETV
003800     05  VARIANCE            PIC +,+++,++9.99.                    BUDGETV
003900     05  PL-PCT              PIC ----9.9.                         BUDGETV
004000     05  PL-PCT-X REDEFINES PL-PCT PIC X(7).                      BUDGETV
004100     05  PL-FLAG             PIC X(4).                            BUDGETV
004200 PROCEDURE DIVISION.                                              BUDGETV
004300 0000-MAIN.                                                       BUDGETV
004400     INITIALIZE DEPT-TOTALS.                                      BUDGETV
004500     OPEN INPUT BUDGET-FILE.                                      BUDGETV
004600     READ BUDGET-FILE AT END MOVE "1" TO EOF-FLAG.                BUDGETV
004700     MOVE BR-DEPT TO LAST-DEPT.                                   BUDGETV
004800     DISPLAY "DEPARTMENT " LAST-DEPT.                             BUDGETV
004900     PERFORM 1000-DETAIL UNTIL EOF-FLAG = "1".                    BUDGETV
005000     PERFORM 2000-DEPT-TOTAL.                                     BUDGETV
005100     MOVE "COMPANY" TO PL-NAME.                                   BUDGETV
005200     MOVE CORRESPONDING COMPANY-TOTALS TO PRINT-LINE.             BUDGETV
005300     MOVE CORRESPONDING COMPANY-TOTALS TO LINE-AMOUNTS.           BUDGETV
005400     PERFORM 3000-PERCENT.                                        BUDGETV
005500     DISPLAY PRINT-LINE.                                          BUDGETV
005600     CLOSE BUDGET-FILE.                                           BUDGETV
005700     STOP RUN.                                                    BUDGETV
005800 1000-DETAIL.                                                     BUDGETV
005900     IF BR-DEPT NOT = LAST-DEPT                                   BUDGETV
006000         PERFORM 2000-DEPT-TOTAL                                  BUDGETV
006100         MOVE BR-DEPT TO LAST-DEPT                                BUDGETV
006200         DISPLAY "DEPARTMENT " LAST-DEPT.                         BUDGETV
006300     MOVE CORR BUDGET-REC TO LINE-AMOUNTS.                        BUDGETV
006400     SUBTRACT BUDGET OF LINE-AMOUNTS FROM ACTUAL OF LINE-AMOUNTS  BUDGETV
006500         GIVING VARIANCE OF LINE-AMOUNTS.                         BUDGETV
006600     ADD CORRESPONDING LINE-AMOUNTS TO DEPT-TOTALS.               BUDGETV
006700     MOVE BR-ACCOUNT TO PL-NAME.                                  BUDGETV
006800     MOVE CORR LINE-AMOUNTS TO PRINT-LINE.                        BUDGETV
006900     PERFORM 3000-PERCENT.                                        BUDGETV
007000     DISPLAY PRINT-LINE.                                          BUDGETV
007100     READ BUDGET-FILE AT END MOVE "1" TO EOF-FLAG.                BUDGETV
007200 2000-DEPT-TOTAL.                                                 BUDGETV
007300     MOVE "  TOTAL" TO PL-NAME.                                   BUDGETV
007400     MOVE CORR DEPT-TOTALS TO PRINT-LINE.                         BUDGETV
007500     MOVE CORR DEPT-TOTALS TO LINE-AMOUNTS.                       BUDGETV
007600     PERFORM 3000-PERCENT.                                        BUDGETV
007700     DISPLAY PRINT-LINE.                                          BUDGETV
007800     ADD CORR DEPT-TOTALS TO COMPANY-TOTALS.                      BUDGETV
007900     INITIALIZE DEPT-TOTALS.                                      BUDGETV
008000 3000-PERCENT.                                                    BUDGETV
008100     MOVE "N" TO PCT-ERROR.                                       BUDGETV
008200     MOVE SPACES TO PL-FLAG.                                      BUDGETV
008300     COMPUTE PCT ROUNDED = VARIANCE OF LINE-AMOUNTS * 100         BUDGETV
008400         / BUDGET OF LINE-AMOUNTS                                 BUDGETV
008500         ON SIZE ERROR MOVE "Y" TO PCT-ERROR.                     BUDGETV
008600     IF PCT-ERROR = "Y"                                           BUDGETV
008700         MOVE "    N/A" TO PL-PCT-X                               BUDGETV
008800     ELSE                                                         BUDGETV
008900         MOVE PCT TO PL-PCT                                       BUDGETV
009000         IF PCT > 10 MOVE " <<<" TO PL-FLAG                       BUDGETV
009100         ELSE IF PCT < -10 MOVE " >>>" TO PL-FLAG.                BUDGETV
