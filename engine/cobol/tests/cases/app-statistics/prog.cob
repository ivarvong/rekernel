>>SOURCE FORMAT FREE
IDENTIFICATION DIVISION.
PROGRAM-ID. Stats.
ENVIRONMENT DIVISION.
CONFIGURATION SECTION.
REPOSITORY.
    FUNCTION ALL INTRINSIC.
DATA DIVISION.
WORKING-STORAGE SECTION.
01 DataValues.
   05 PIC S9(3)V9 VALUE 12.5.
   05 PIC S9(3)V9 VALUE 7.
   05 PIC S9(3)V9 VALUE 3.2.
   05 PIC S9(3)V9 VALUE 19.
   05 PIC S9(3)V9 VALUE 7.
   05 PIC S9(3)V9 VALUE -4.
   05 PIC S9(3)V9 VALUE 11.1.
   05 PIC S9(3)V9 VALUE 8.6.
01 REDEFINES DataValues.
   05 X PIC S9(3)V9 OCCURS 8 TIMES.
01 YValues.
   05 Y PIC S9(5)V99 OCCURS 8 TIMES.
01 N PIC 99 VALUE 8.
01 I PIC 99.
01 J PIC 99.
01 Total PIC S9(6)V9(4).
01 SquareSum PIC S9(9)V9(6).
01 MeanX PIC S9(5)V9(6).
01 MeanY PIC S9(5)V9(6).
01 Var-X PIC S9(7)V9(6).
01 Var-Y PIC S9(9)V9(6).
01 Covar PIC S9(9)V9(6).
01 Slope PIC S9(5)V9(6).
01 Offset PIC S9(5)V9(6).
01 CorrCoef PIC S9V9(6).
01 Shown PIC -(6)9.9(4).
01 Sorted.
   05 Z PIC S9(3)V9 OCCURS 8 TIMES.
01 Temp PIC S9(3)V9.
01 BestCount PIC 99 VALUE 0.
01 ThisCount PIC 99.
01 ModeValue PIC S9(3)V9.
PROCEDURE DIVISION.
Main-Program.
    PERFORM Mean-And-Variance
    PERFORM Sort-Copy
    PERFORM By-Function
    PERFORM Regression
    STOP RUN.

Mean-And-Variance.
    MOVE 0 TO Total SquareSum
    PERFORM VARYING I FROM 1 BY 1 UNTIL I > N
        ADD X(I) TO Total
        COMPUTE SquareSum = SquareSum + X(I) ** 2
    END-PERFORM
    DIVIDE Total BY N GIVING MeanX ROUNDED
    COMPUTE Var-X ROUNDED = SquareSum / N - (Total / N) ** 2
    MOVE Total TO Shown
    DISPLAY "sum                " Shown
    MOVE MeanX TO Shown
    DISPLAY "mean               " Shown
    MOVE Var-X TO Shown
    DISPLAY "variance           " Shown
    COMPUTE Shown ROUNDED = SQRT(Var-X)
    DISPLAY "deviation          " Shown
    COMPUTE Shown ROUNDED = SQRT(Var-X * N / (N - 1))
    DISPLAY "sample deviation   " Shown.

Sort-Copy.
    MOVE DataValues TO Sorted
    PERFORM VARYING I FROM 1 BY 1 UNTIL I = N
        PERFORM VARYING J FROM I BY 1 UNTIL J > N
            IF Z(J) < Z(I)
                MOVE Z(I) TO Temp
                MOVE Z(J) TO Z(I)
                MOVE Temp TO Z(J)
            END-IF
        END-PERFORM
    END-PERFORM
    PERFORM VARYING I FROM 1 BY 1 UNTIL I > N
        MOVE 0 TO ThisCount
        PERFORM VARYING J FROM 1 BY 1 UNTIL J > N
            IF Z(J) = Z(I) ADD 1 TO ThisCount END-IF
        END-PERFORM
        IF ThisCount > BestCount
            MOVE ThisCount TO BestCount
            MOVE Z(I) TO ModeValue
        END-IF
    END-PERFORM
    COMPUTE Shown = (Z(N / 2) + Z(N / 2 + 1)) / 2
    DISPLAY "median by hand     " Shown
    MOVE ModeValue TO Shown
    DISPLAY "mode               " Shown " seen " BestCount
    DISPLAY "sorted" WITH NO ADVANCING
    PERFORM VARYING I FROM 1 BY 1 UNTIL I > N
        DISPLAY " " Z(I) WITH NO ADVANCING
    END-PERFORM
    DISPLAY SPACE.

By-Function.
    MOVE MEAN(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "MEAN               " Shown
    MOVE MEDIAN(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "MEDIAN             " Shown
    MOVE MAX(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "MAX                " Shown
    MOVE MIN(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "MIN                " Shown
    MOVE RANGE(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "RANGE              " Shown
    MOVE MIDRANGE(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "MIDRANGE           " Shown
    MOVE ORD-MAX(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "ORD-MAX            " Shown
    MOVE ORD-MIN(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "ORD-MIN            " Shown
    MOVE SUM(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8)) TO Shown
    DISPLAY "SUM                " Shown
    COMPUTE Shown ROUNDED = VARIANCE(X(1) X(2) X(3) X(4) X(5) X(6) X(7) X(8))
    DISPLAY "VARIANCE           " Shown.

Regression.
*> y = 2.5 x + 4 with a disturbance that alternates
    PERFORM VARYING I FROM 1 BY 1 UNTIL I > N
        COMPUTE Y(I) = 2.5 * X(I) + 4
        IF MOD(I, 2) = 0 ADD 1.25 TO Y(I) ELSE SUBTRACT 1.25 FROM Y(I) END-IF
    END-PERFORM
    MOVE 0 TO Total SquareSum Covar
    PERFORM VARYING I FROM 1 BY 1 UNTIL I > N
        ADD Y(I) TO Total
        COMPUTE SquareSum = SquareSum + Y(I) * Y(I)
        COMPUTE Covar = Covar + X(I) * Y(I)
    END-PERFORM
    DIVIDE Total BY N GIVING MeanY ROUNDED
    COMPUTE Var-Y ROUNDED = SquareSum / N - MeanY * MeanY
    COMPUTE Covar ROUNDED = Covar / N - MeanX * MeanY
    COMPUTE Slope ROUNDED = Covar / Var-X
    COMPUTE Offset ROUNDED = MeanY - Slope * MeanX
    COMPUTE CorrCoef ROUNDED = Covar / SQRT(Var-X * Var-Y)
    MOVE Slope TO Shown
    DISPLAY "slope              " Shown
    MOVE Offset TO Shown
    DISPLAY "offset             " Shown
    MOVE CorrCoef TO Shown
    DISPLAY "correlation        " Shown
    COMPUTE Shown ROUNDED = Slope * 10 + Offset
    DISPLAY "at x = 10          " Shown.
