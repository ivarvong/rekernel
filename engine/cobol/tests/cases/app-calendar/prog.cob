       IDENTIFICATION DIVISION.
       PROGRAM-ID. CALENDAR.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 REQUESTS.
          02 FILLER PIC X(6) VALUE "200002".
          02 FILLER PIC X(6) VALUE "202103".
          02 FILLER PIC X(6) VALUE "190009".
       01 FILLER REDEFINES REQUESTS.
          02 REQUEST OCCURS 3.
             03 REQ-YEAR   PIC 9(4).
             03 REQ-MONTH  PIC 9(2).
       01 MONTH-DATA.
          02 FILLER PIC X(11) VALUE "JANUARY  31".
          02 FILLER PIC X(11) VALUE "FEBRUARY 28".
          02 FILLER PIC X(11) VALUE "MARCH    31".
          02 FILLER PIC X(11) VALUE "APRIL    30".
          02 FILLER PIC X(11) VALUE "MAY      31".
          02 FILLER PIC X(11) VALUE "JUNE     30".
          02 FILLER PIC X(11) VALUE "JULY     31".
          02 FILLER PIC X(11) VALUE "AUGUST   31".
          02 FILLER PIC X(11) VALUE "SEPTEMBER30".
          02 FILLER PIC X(11) VALUE "OCTOBER  31".
          02 FILLER PIC X(11) VALUE "NOVEMBER 30".
          02 FILLER PIC X(11) VALUE "DECEMBER 31".
       01 MONTH-TABLE REDEFINES MONTH-DATA.
          02 MONTH-ENTRY OCCURS 12.
             03 MONTH-NAME PIC X(9).
             03 MONTH-DAYS PIC 99.
       01 DAY-NAMES PIC X(21) VALUE "SatSunMonTueWedThuFri".
       01 FILLER REDEFINES DAY-NAMES.
          02 DAY-NAME PIC XXX OCCURS 7.
       01 R          PIC 9.
       01 D          PIC 99.
       01 LAST-DAY   PIC 99.
       01 LEAP-SW    PIC 9.
          88 IS-LEAP VALUE 1.
       01 ZELLER-WORK COMP.
          02 Z-Y     PIC S9(4).
          02 Z-M     PIC S9(4).
          02 Z-D     PIC S9(4).
          02 Z-SUM   PIC S9(8).
          02 Z-Q     PIC S9(8).
          02 Z-T1    PIC S9(8).
          02 Z-T2    PIC S9(8).
          02 Z-T3    PIC S9(8).
          02 Z-T4    PIC S9(8).
          02 Z-DOW   PIC S9(4).
       01 WEEK-LINE.
          02 WK      OCCURS 7.
             03 WK-DAY PIC ZZZ.
       01 COLUMN-NO  PIC 9.
       01 DAY-OF-YEAR PIC 999.
       01 I          PIC 99.
       01 HEAD-LINE.
          02 H-MONTH PIC X(10).
          02 H-YEAR  PIC 9(4).
          02 FILLER  PIC X(7) VALUE " (leap)".
       PROCEDURE DIVISION.
       MAIN-LINE.
           PERFORM PRINT-MONTH VARYING R FROM 1 BY 1 UNTIL R > 3
           PERFORM FAMOUS-DAYS
           STOP RUN.
       PRINT-MONTH.
           PERFORM SET-LEAP
           MOVE MONTH-NAME (REQ-MONTH (R)) TO H-MONTH
           MOVE REQ-YEAR (R) TO H-YEAR
           IF IS-LEAP
               DISPLAY HEAD-LINE
           ELSE
               DISPLAY H-MONTH H-YEAR
           END-IF
           DISPLAY " Su Mo Tu We Th Fr Sa"
           MOVE REQ-YEAR (R) TO Z-Y
           MOVE REQ-MONTH (R) TO Z-M
           MOVE 1 TO Z-D
           PERFORM ZELLER
      *   Zeller: 0 is Saturday; our columns start at Sunday
           IF Z-DOW = 0
               MOVE 7 TO COLUMN-NO
           ELSE
               MOVE Z-DOW TO COLUMN-NO
           END-IF
           MOVE MONTH-DAYS (REQ-MONTH (R)) TO LAST-DAY
           IF IS-LEAP AND REQ-MONTH (R) = 2
               ADD 1 TO LAST-DAY
           END-IF
           MOVE SPACES TO WEEK-LINE
           PERFORM VARYING D FROM 1 BY 1 UNTIL D > LAST-DAY
               MOVE D TO WK-DAY (COLUMN-NO)
               IF COLUMN-NO = 7
                   DISPLAY WEEK-LINE
                   MOVE SPACES TO WEEK-LINE
                   MOVE 1 TO COLUMN-NO
               ELSE
                   ADD 1 TO COLUMN-NO
               END-IF
           END-PERFORM
           IF WEEK-LINE NOT = SPACES
               DISPLAY WEEK-LINE
           END-IF
           MOVE LAST-DAY TO DAY-OF-YEAR
           COMPUTE I = REQ-MONTH (R) - 1
           PERFORM UNTIL I = 0
               ADD MONTH-DAYS (I) TO DAY-OF-YEAR
               IF I = 2 AND IS-LEAP
                   ADD 1 TO DAY-OF-YEAR
               END-IF
               SUBTRACT 1 FROM I
           END-PERFORM
           DISPLAY "LAST DAY IS DAY " DAY-OF-YEAR.
       SET-LEAP.
           MOVE 0 TO LEAP-SW
           IF FUNCTION MOD (REQ-YEAR (R), 4) = 0
               AND FUNCTION MOD (REQ-YEAR (R), 100) NOT = 0
               OR FUNCTION MOD (REQ-YEAR (R), 400) = 0
               SET IS-LEAP TO TRUE
           END-IF.
       ZELLER.
           IF Z-M < 3
               ADD 12 TO Z-M
               SUBTRACT 1 FROM Z-Y
           END-IF
           COMPUTE Z-T1 = 13 * (Z-M + 1) / 5
           DIVIDE Z-Y BY 4 GIVING Z-T2
           DIVIDE Z-Y BY 100 GIVING Z-T3
           DIVIDE Z-Y BY 400 GIVING Z-T4
           COMPUTE Z-SUM = Z-D + Z-T1 + Z-Y + Z-T2 - Z-T3 + Z-T4
           DIVIDE Z-SUM BY 7 GIVING Z-Q REMAINDER Z-DOW.
       FAMOUS-DAYS.
           MOVE 1969 TO Z-Y MOVE 7 TO Z-M MOVE 20 TO Z-D
           PERFORM ZELLER
           DISPLAY "1969-07-20 " DAY-NAME (Z-DOW + 1)
           MOVE 1752 TO Z-Y MOVE 9 TO Z-M MOVE 14 TO Z-D
           PERFORM ZELLER
           DISPLAY "1752-09-14 " DAY-NAME (Z-DOW + 1)
           MOVE 2000 TO Z-Y MOVE 1 TO Z-M MOVE 1 TO Z-D
           PERFORM ZELLER
           DISPLAY "2000-01-01 " DAY-NAME (Z-DOW + 1)
           MOVE 1959 TO Z-Y MOVE 12 TO Z-M MOVE 17 TO Z-D
           PERFORM ZELLER
           DISPLAY "1959-12-17 " DAY-NAME (Z-DOW + 1).
