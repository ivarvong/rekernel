       IDENTIFICATION DIVISION.
       PROGRAM-ID. STRINGS.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  FIRST-NM        PIC X(10) VALUE "GRACE".
       01  LAST-NM         PIC X(10) VALUE "HOPPER".
       01  TITLE-NM        PIC X(12) VALUE "ADMIRAL*NAVY".
       01  FULL-NM         PIC X(30).
       01  PTR             PIC 99.
       01  NUM-PART        PIC 9(3) VALUE 42.
       PROCEDURE DIVISION.
       BUILD.
           MOVE ALL "." TO FULL-NM.
           STRING FIRST-NM DELIMITED BY SPACE
                  " "      DELIMITED BY SIZE
                  LAST-NM  DELIMITED BY SPACE
               INTO FULL-NM.
           DISPLAY "[" FULL-NM "]".
           MOVE SPACES TO FULL-NM.
           STRING FIRST-NM LAST-NM DELIMITED BY SIZE INTO FULL-NM.
           DISPLAY "[" FULL-NM "]".
           MOVE SPACES TO FULL-NM. MOVE 5 TO PTR.
           STRING TITLE-NM DELIMITED BY "*"
                  ", " NUM-PART DELIMITED SIZE
               INTO FULL-NM WITH POINTER PTR.
           DISPLAY "[" FULL-NM "] " PTR.
           STRING "+" DELIMITED BY SIZE FIRST-NM DELIMITED BY "AC"
               INTO FULL-NM POINTER PTR.
           DISPLAY "[" FULL-NM "] " PTR.
           STRING LAST-NM DELIMITED BY "PP" LAST-NM DELIMITED BY "ZZ"
               INTO FULL-NM.
           DISPLAY "[" FULL-NM "] " PTR.
           STRING SPACE QUOTE ZERO DELIMITED BY SIZE INTO FULL-NM.
           DISPLAY "[" FULL-NM "]".
           STOP RUN.
