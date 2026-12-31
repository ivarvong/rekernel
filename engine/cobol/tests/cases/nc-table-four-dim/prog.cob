       IDENTIFICATION DIVISION.
       PROGRAM-ID. TABLE5.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  T5.
           02  D1 OCCURS 2 INDEXED BY I1.
            03  D2 OCCURS 2 INDEXED BY I2.
             04  D3 OCCURS 3 INDEXED BY I3.
              05  D4 OCCURS 2 INDEXED BY I4.
               06  D5 PIC 9(5) COMP-3 OCCURS 2 INDEXED BY I5.
       01  N                  PIC 9(5) VALUE 0.
       01  SHOWN              PIC ZZ9.
       PROCEDURE DIVISION.
       LOAD-TABLE.
           PERFORM VARYING I1 FROM 1 BY 1 UNTIL I1 > 2
             AFTER I2 FROM 1 BY 1 UNTIL I2 > 2
             AFTER I3 FROM 1 BY 1 UNTIL I3 > 3
             AFTER I4 FROM 1 BY 1 UNTIL I4 > 2
             AFTER I5 FROM 1 BY 1 UNTIL I5 > 2
               ADD 1 TO N
               MOVE N TO D5(I1 I2 I3 I4 I5)
           END-PERFORM.
           DISPLAY "COUNT     " N.
           DISPLAY "1 1 1 1 1 " D5(1 1 1 1 1).
           DISPLAY "1 1 1 2 1 " D5(1 1 1 2 1).
           DISPLAY "1 1 3 1 1 " D5(1 1 3 1 1).
           DISPLAY "1 2 1 1 1 " D5(1 2 1 1 1).
           DISPLAY "2 1 1 1 1 " D5(2 1 1 1 1).
           DISPLAY "2 2 3 2 2 " D5(2 2 3 2 2).
           SET I1 I2 I4 TO 1. SET I3 TO 2. SET I5 TO 2.
           MOVE D5(I1 I2 I3 I4 I5) TO SHOWN.
           DISPLAY "INDEXED   " SHOWN.
           MOVE D5(I1 + 1 I2 + 1 I3 - 1 I4 + 1 I5 - 1) TO SHOWN.
           DISPLAY "RELATIVE  " SHOWN.
           MOVE D3(1 1 1) TO D3(2 2 3).
           DISPLAY "GROUP     " D5(2 2 3 1 1) " " D5(2 2 3 2 2).
           DISPLAY "SIZE      " FUNCTION LENGTH(T5).
           STOP RUN.
