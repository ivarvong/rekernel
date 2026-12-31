       IDENTIFICATION DIVISION.
       PROGRAM-ID. FNTRIG.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  PI-VAL    PIC 9V9(12) VALUE 3.141592653590.
       01  R         PIC S9(4)V9(6).
       01  E         PIC ---9.9(6).
       01  DEG       PIC 999.
       01  S         PIC S9V9(6).
       01  C         PIC S9V9(6).
       01  E-SIN        PIC -9.9(6).
       01  E-COS        PIC -9.9(6).
       PROCEDURE DIVISION.
       MAIN.
           PERFORM VARYING DEG FROM 0 BY 45 UNTIL DEG > 360
               COMPUTE S ROUNDED = FUNCTION SIN(DEG * PI-VAL / 180)
               COMPUTE C ROUNDED = FUNCTION COS(DEG * PI-VAL / 180)
               MOVE S TO E-SIN
               MOVE C TO E-COS
               DISPLAY DEG " SIN " E-SIN " COS " E-COS
           END-PERFORM.
           COMPUTE R ROUNDED = FUNCTION TAN(1).
           MOVE R TO E. DISPLAY "TAN 1    " E.
           COMPUTE R ROUNDED = FUNCTION ASIN(0.5).
           MOVE R TO E. DISPLAY "ASIN .5  " E.
           COMPUTE R ROUNDED = FUNCTION ACOS(-1).
           MOVE R TO E. DISPLAY "ACOS -1  " E.
           COMPUTE R ROUNDED = FUNCTION ATAN(1) * 4.
           MOVE R TO E. DISPLAY "4 ATAN 1 " E.
           COMPUTE R ROUNDED = FUNCTION ACOS(1).
           MOVE R TO E. DISPLAY "ACOS 1   " E.
           COMPUTE R ROUNDED = FUNCTION ATAN(-0.75).
           MOVE R TO E. DISPLAY "ATAN-.75 " E.
           STOP RUN.
