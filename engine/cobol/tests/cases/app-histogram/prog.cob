       IDENTIFICATION DIVISION.
       PROGRAM-ID. HISTO.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  SAMPLE-LIST.
           05  FILLER PIC X(48) VALUE
               "012318192021222223242425252526272829303133353841".
           05  FILLER PIC X(32) VALUE
               "24262523222721292028235544261714".
       01  SAMPLES REDEFINES SAMPLE-LIST.
           05  SAMPLE              PIC 99 OCCURS 40.
       01  CLASS-WIDTH             PIC 99 VALUE 5.
       01  CLASSES.
           05  CLASS-ENTRY         OCCURS 12.
               10  CLASS-COUNT     PIC 99 VALUE 0.
       01  K                       PIC 99.
       01  C                       PIC 99.
       01  HIGHEST                 PIC 99 VALUE 0.
       01  LEVEL-NO                PIC 99.
       01  RUNNING                 PIC 999 VALUE 0.
       01  CLASS-LINE.
           05  CL-FROM             PIC Z9.
           05  FILLER              PIC X VALUE "-".
           05  CL-TO               PIC 99.
           05  FILLER              PIC X VALUE SPACE.
           05  CL-COUNT            PIC Z9.
           05  FILLER              PIC X VALUE SPACE.
           05  CL-PERCENT          PIC ZZ9.9.
           05  CL-CUMULATIVE       PIC ZZZ9.9.
           05  FILLER              PIC X VALUE SPACE.
           05  CL-BAR              PIC X(20).
       01  UP-LINE.
           05  UP-CELL OCCURS 12.
               10  UP-MARK         PIC X(3).
       01  LAST-CLASS              PIC 99.
       PROCEDURE DIVISION.
       MAIN SECTION.
       COUNT-THEM.
           PERFORM VARYING K FROM 1 BY 1 UNTIL K > 40
               DIVIDE SAMPLE (K) BY CLASS-WIDTH GIVING C
               ADD 1 TO C
               ADD 1 TO CLASS-COUNT (C)
               IF CLASS-COUNT (C) > HIGHEST
                   MOVE CLASS-COUNT (C) TO HIGHEST
               END-IF
               IF C > LAST-CLASS OR K = 1 MOVE C TO LAST-CLASS END-IF
           END-PERFORM.
           DISPLAY "CLASS  N     %   CUM  BAR".
           PERFORM SIDEWAYS VARYING C FROM 1 BY 1 UNTIL C > LAST-CLASS.
           PERFORM UPRIGHT VARYING LEVEL-NO FROM HIGHEST BY -1
               UNTIL LEVEL-NO = 0.
           MOVE ALL "-" TO UP-LINE.
           DISPLAY "   +" UP-LINE.
           PERFORM VARYING C FROM 1 BY 1 UNTIL C > 12
               COMPUTE CL-FROM = (C - 1) * CLASS-WIDTH
               MOVE CL-FROM TO UP-MARK (C)
           END-PERFORM.
           DISPLAY "    " UP-LINE.
           STOP RUN.
       SIDEWAYS SECTION.
       S-1.
           COMPUTE CL-FROM = (C - 1) * CLASS-WIDTH.
           COMPUTE CL-TO = C * CLASS-WIDTH - 1.
           MOVE CLASS-COUNT (C) TO CL-COUNT.
           ADD CLASS-COUNT (C) TO RUNNING.
           COMPUTE CL-PERCENT ROUNDED = CLASS-COUNT (C) * 100 / 40.
           COMPUTE CL-CUMULATIVE ROUNDED = RUNNING * 100 / 40.
           MOVE SPACES TO CL-BAR.
           IF CLASS-COUNT (C) > 0
               MOVE ALL "=" TO CL-BAR (1:CLASS-COUNT (C)).
           DISPLAY CLASS-LINE.
       UPRIGHT SECTION.
       U-1.
           MOVE SPACES TO UP-LINE.
           PERFORM VARYING C FROM 1 BY 1 UNTIL C > LAST-CLASS
               IF CLASS-COUNT (C) >= LEVEL-NO MOVE " X" TO UP-MARK (C)
               END-IF
           END-PERFORM.
           DISPLAY " " LEVEL-NO "|" UP-LINE.
