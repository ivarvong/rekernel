       IDENTIFICATION DIVISION.
       PROGRAM-ID. SORTMIX.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT SF ASSIGN "mix.srt".
           SELECT TF ASSIGN "trips.txt" LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       SD  SF.
       01  S-REC.
           02 S-CITY    PIC X(6).
           02 S-DAY     PIC 99.
           02 S-MILES   PIC 9(4).
           02 S-ID      PIC X(2).
       FD  TF.
       01  T-REC        PIC X(14).
       WORKING-STORAGE SECTION.
       01  DONE-FLAG    PIC 9 VALUE 0.
           88 NO-MORE   VALUE 1.
       PROCEDURE DIVISION.
       A000.
           SORT SF
               ASCENDING KEY S-CITY
               DESCENDING KEY S-MILES
               ASCENDING KEY S-DAY
               USING TF
               OUTPUT PROCEDURE B000.
           STOP RUN.
       B000.
           PERFORM UNTIL NO-MORE
               RETURN SF RECORD
                   AT END SET NO-MORE TO TRUE
                   NOT AT END
                       DISPLAY S-CITY " " S-MILES " DAY " S-DAY " " S-ID
               END-RETURN
           END-PERFORM.
