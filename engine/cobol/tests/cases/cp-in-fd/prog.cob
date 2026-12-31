       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPFD.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           COPY "sel.cpy" REPLACING ==LOGICAL== BY ==IN-F==
               =="PHYSICAL"== BY =="depts.txt"==.
           COPY "sel.cpy" REPLACING ==LOGICAL== BY ==OUT-F==
               =="PHYSICAL"== BY =="depts.new"==.
       DATA DIVISION.
       FILE SECTION.
       FD  IN-F.
       COPY "dept.cpy" REPLACING ==:PFX:== BY ==I==.
       FD  OUT-F.
       COPY "dept.cpy" REPLACING ==:PFX:== BY ==O==.
       WORKING-STORAGE SECTION.
       01  EOF-FLAG      PIC X VALUE "N".
       PROCEDURE DIVISION.
       MAIN.
           OPEN INPUT IN-F OUTPUT OUT-F.
           PERFORM UNTIL EOF-FLAG = "Y"
               READ IN-F AT END MOVE "Y" TO EOF-FLAG
               NOT AT END
                   MOVE I-DEPT TO O-DEPT
                   ADD 100 TO O-NO
                   WRITE O-DEPT
                   DISPLAY O-DEPT
               END-READ
           END-PERFORM.
           CLOSE IN-F OUT-F.
           STOP RUN.
