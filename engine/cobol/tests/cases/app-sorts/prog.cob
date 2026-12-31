       IDENTIFICATION DIVISION.
       PROGRAM-ID. SORTDEMO.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  INPUT-NUMBERS.
           05  FILLER PIC X(32) VALUE "0503008705120061090801700897".
           05  FILLER PIC X(28) VALUE "0275065304260154050906120677".
       01  FILLER REDEFINES INPUT-NUMBERS.
           05  FILLER OCCURS 15.
               10  IN-NUM          PIC 9(4).
       01  N                       PIC S9(4) COMP VALUE 15.
       01  WORK-TABLE.
           05  T                   PIC S9(4) COMP OCCURS 15.
       01  VARS COMP.
           05  I                   PIC S9(4).
           05  J                   PIC S9(4).
           05  K                   PIC S9(4).
           05  GAP                 PIC S9(4).
           05  LO                  PIC S9(4).
           05  HI                  PIC S9(4).
           05  PIVOT               PIC S9(4).
           05  TEMP                PIC S9(4).
           05  SP                  PIC S9(4).
       01  RANGE-STACK.
           05  RANGE-ENTRY         OCCURS 20.
               10  STACK-LO        PIC S9(4) COMP.
               10  STACK-HI        PIC S9(4) COMP.
       01  COMPARES                PIC 9(5).
       01  SWAPS                   PIC 9(5).
       01  SWAPPED                 PIC X.
           88  NO-SWAP             VALUE "N".
       01  ALGORITHM                  PIC X(10).
       01  OUT-LINE.
           05  OUT-NUM             PIC Z(3)9 OCCURS 15.
       01  ORDER-CHECK             PIC X(6).
       PROCEDURE DIVISION.
       DRIVER SECTION.
       D-1.
           PERFORM LOAD-TABLE.
           MOVE "INPUT" TO ALGORITHM.
           PERFORM SHOW-TABLE.
           PERFORM BUBBLE-SORT.
           PERFORM INSERTION-SORT.
           PERFORM SELECTION-SORT.
           PERFORM SHELL-SORT.
           PERFORM QUICK-SORT.
           STOP RUN.
       LOAD-TABLE SECTION.
       L-1.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > 14
               IF IN-NUM (I) IS NUMERIC
                   MOVE IN-NUM (I) TO T (I)
               ELSE
                   MOVE -1 TO T (I)
               END-IF
           END-PERFORM.
           MOVE 87 TO T (15).
           MOVE 0 TO COMPARES SWAPS.
       SHOW-TABLE SECTION.
       S-1.
           MOVE "SORTED" TO ORDER-CHECK.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I > N
               MOVE T (I) TO OUT-NUM (I)
               IF I > 1
                   IF T (I - 1) > T (I) MOVE "MIXED" TO ORDER-CHECK
                   END-IF
               END-IF
           END-PERFORM.
           DISPLAY ALGORITHM " " ORDER-CHECK " COMPARES " COMPARES
               " MOVES " SWAPS.
           DISPLAY OUT-LINE.
       SWAP-IJ SECTION.
       SW-1.
           MOVE T (I) TO TEMP.
           MOVE T (J) TO T (I).
           MOVE TEMP TO T (J).
           ADD 1 TO SWAPS.
       BUBBLE-SORT SECTION.
       B-1.
           PERFORM LOAD-TABLE.
           MOVE "Y" TO SWAPPED.
           MOVE N TO K.
           PERFORM UNTIL NO-SWAP
               MOVE "N" TO SWAPPED
               SUBTRACT 1 FROM K
               PERFORM VARYING I FROM 1 BY 1 UNTIL I > K
                   ADD 1 TO COMPARES
                   IF T (I) > T (I + 1)
                       COMPUTE J = I + 1
                       PERFORM SWAP-IJ
                       MOVE "Y" TO SWAPPED
                   END-IF
               END-PERFORM
           END-PERFORM.
           MOVE "BUBBLE" TO ALGORITHM.
           PERFORM SHOW-TABLE.
       INSERTION-SORT SECTION.
       IN-1.
           PERFORM LOAD-TABLE.
           PERFORM VARYING I FROM 2 BY 1 UNTIL I > N
               MOVE T (I) TO TEMP
               MOVE I TO J
               PERFORM UNTIL J = 1
                   ADD 1 TO COMPARES
                   IF T (J - 1) NOT > TEMP
                       EXIT PERFORM
                   END-IF
                   MOVE T (J - 1) TO T (J)
                   ADD 1 TO SWAPS
                   SUBTRACT 1 FROM J
               END-PERFORM
               MOVE TEMP TO T (J)
           END-PERFORM.
           MOVE "INSERTION" TO ALGORITHM.
           PERFORM SHOW-TABLE.
       SELECTION-SORT SECTION.
       SE-1.
           PERFORM LOAD-TABLE.
           PERFORM VARYING I FROM 1 BY 1 UNTIL I = N
               MOVE I TO J
               COMPUTE K = I + 1
               PERFORM VARYING K FROM K BY 1 UNTIL K > N
                   ADD 1 TO COMPARES
                   IF T (K) < T (J) MOVE K TO J END-IF
               END-PERFORM
               IF J NOT = I PERFORM SWAP-IJ END-IF
           END-PERFORM.
           MOVE "SELECTION" TO ALGORITHM.
           PERFORM SHOW-TABLE.
       SHELL-SORT SECTION.
       SH-1.
           PERFORM LOAD-TABLE.
           DIVIDE N BY 2 GIVING GAP.
           PERFORM UNTIL GAP = 0
               COMPUTE K = GAP + 1
               PERFORM VARYING K FROM K BY 1 UNTIL K > N
                   MOVE T (K) TO TEMP
                   MOVE K TO J
                   PERFORM WITH TEST BEFORE UNTIL J NOT > GAP
                       ADD 1 TO COMPARES
                       IF T (J - GAP) NOT > TEMP EXIT PERFORM END-IF
                       MOVE T (J - GAP) TO T (J)
                       ADD 1 TO SWAPS
                       SUBTRACT GAP FROM J
                   END-PERFORM
                   MOVE TEMP TO T (J)
               END-PERFORM
               DIVIDE 2 INTO GAP
           END-PERFORM.
           MOVE "SHELL" TO ALGORITHM.
           PERFORM SHOW-TABLE.
       QUICK-SORT SECTION.
       Q-1.
           PERFORM LOAD-TABLE.
           MOVE 1 TO SP STACK-LO (1).
           MOVE N TO STACK-HI (1).
       Q-NEXT.
           IF SP = 0 GO TO Q-DONE.
           MOVE STACK-LO (SP) TO LO I.
           MOVE STACK-HI (SP) TO HI J.
           SUBTRACT 1 FROM SP.
           COMPUTE K = (LO + HI) / 2.
           MOVE T (K) TO PIVOT.
       Q-PARTITION.
           PERFORM UNTIL T (I) NOT < PIVOT
               ADD 1 TO I COMPARES
           END-PERFORM.
           PERFORM UNTIL T (J) NOT > PIVOT
               SUBTRACT 1 FROM J
               ADD 1 TO COMPARES
           END-PERFORM.
           IF I NOT > J
               IF I NOT = J PERFORM SWAP-IJ END-IF
               ADD 1 TO I
               SUBTRACT 1 FROM J.
           IF I NOT > J GO TO Q-PARTITION.
           IF LO < J
               ADD 1 TO SP
               MOVE LO TO STACK-LO (SP)
               MOVE J TO STACK-HI (SP).
           IF I < HI
               ADD 1 TO SP
               MOVE I TO STACK-LO (SP)
               MOVE HI TO STACK-HI (SP).
           GO TO Q-NEXT.
       Q-DONE.
           MOVE "QUICK" TO ALGORITHM.
           PERFORM SHOW-TABLE.
