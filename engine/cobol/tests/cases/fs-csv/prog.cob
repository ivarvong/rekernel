       IDENTIFICATION DIVISION.
       PROGRAM-ID. CSVIN.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT CSV ASSIGN "data.csv" ORGANIZATION LINE SEQUENTIAL.
           SELECT TXT ASSIGN "data.out" ORGANIZATION LINE SEQUENTIAL.
       DATA DIVISION.
       FILE SECTION.
       FD  CSV.
       01  CSV-LINE         PIC X(80).
       FD  TXT.
       01  TXT-LINE.
           02 T-NAME        PIC X(10).
           02 T-UNITS       PIC ZZZ9.
           02 FILLER        PIC X.
           02 T-PRICE       PIC ZZ9.99.
           02 FILLER        PIC X.
           02 T-EXT         PIC ZZZ,ZZ9.99.
       WORKING-STORAGE SECTION.
       01  FLD-NAME         PIC X(10).
       01  FLD-UNITS        PIC X(6).
       01  FLD-PRICE        PIC X(8).
       01  FLD-EXTRA        PIC X(10).
       01  NF               PIC 9.
       01  U                PIC 9(4).
       01  P                PIC 9(4)V99.
       01  AT-END-FLAG      PIC 9 VALUE 0.
       PROCEDURE DIVISION.
       MAIN.
           OPEN INPUT CSV OUTPUT TXT
           READ CSV AT END MOVE 1 TO AT-END-FLAG END-READ
           DISPLAY "HEADER: " CSV-LINE(1:30)
           PERFORM UNTIL AT-END-FLAG = 1
               READ CSV
                   AT END MOVE 1 TO AT-END-FLAG
                   NOT AT END PERFORM ONE-LINE
               END-READ
           END-PERFORM
           CLOSE CSV TXT
           STOP RUN.
       ONE-LINE.
           MOVE 0 TO NF
           MOVE SPACES TO FLD-NAME FLD-UNITS FLD-PRICE FLD-EXTRA
           UNSTRING CSV-LINE DELIMITED BY "," OR ALL SPACES
               INTO FLD-NAME FLD-UNITS FLD-PRICE FLD-EXTRA
               TALLYING IN NF
           END-UNSTRING
           IF NF < 3
               DISPLAY "SHORT LINE: " FLD-NAME " FIELDS " NF
           ELSE
               COMPUTE U = FUNCTION NUMVAL(FLD-UNITS)
               COMPUTE P = FUNCTION NUMVAL(FLD-PRICE)
               MOVE SPACES TO TXT-LINE
               MOVE FLD-NAME TO T-NAME
               MOVE U TO T-UNITS
               MOVE P TO T-PRICE
               COMPUTE T-EXT = U * P
               WRITE TXT-LINE
               DISPLAY TXT-LINE
           END-IF.
