       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPPART.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       COPY "parts.cpy" REPLACING LEADING ==OLD-== BY ==NEW-==.
       COPY "parts.cpy" REPLACING TRAILING ==-X== BY ==-Y==
                                  ==OLD-GRP== BY ==ALT-GRP==.
       01  OLD-A-X        PIC X VALUE "?".
       PROCEDURE DIVISION.
       MAIN.
           MOVE 1 TO NEW-A-X. MOVE 2 TO NEW-B-X.
           MOVE 3 TO OLD-A-Y. MOVE 4 TO OLD-B-Y.
           DISPLAY NEW-A-X NEW-B-X OLD-A-Y OLD-B-Y OLD-A-X.
           DISPLAY NEW-GRP "/" ALT-GRP.
           STOP RUN.
