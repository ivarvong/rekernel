       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPPSEU.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       COPY "person.cpy" REPLACING ==:TAG:== BY ==EMP==
                                   ==LEN== BY ==8==.
       COPY "person.cpy" REPLACING ==:TAG:== BY ==BOSS==
                                   ==LEN== BY ==12==.
       PROCEDURE DIVISION.
       MAIN.
           MOVE "ALEXANDRINA" TO EMP-NAME BOSS-NAME.
           MOVE 1 TO EMP-NO.
           MOVE 99 TO BOSS-NO.
           SET EMP-ACTIVE TO TRUE.
           MOVE "N" TO BOSS-FLAG.
           DISPLAY EMP-REC "|".
           DISPLAY BOSS-REC "|".
           IF NOT BOSS-ACTIVE DISPLAY "BOSS AWAY".
           DISPLAY FUNCTION LENGTH(EMP-REC) " "
               FUNCTION LENGTH(BOSS-REC).
           STOP RUN.
