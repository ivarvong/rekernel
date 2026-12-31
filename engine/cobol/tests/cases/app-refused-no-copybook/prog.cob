       IDENTIFICATION DIVISION.
       PROGRAM-ID. TOLLS.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
           COPY "tollrates.cpy".
       01  AXLES                   PIC 9.
       01  TOLL                    PIC 9(3)V99.
       01  TOLL-OUT                PIC ZZ9.99.
       PROCEDURE DIVISION.
       MAIN-PARA.
           PERFORM VARYING AXLES FROM 2 BY 1 UNTIL AXLES > 6
               COMPUTE TOLL = BASE-TOLL + (AXLES - 2) * AXLE-TOLL
               MOVE TOLL TO TOLL-OUT
               DISPLAY AXLES " AXLES " TOLL-OUT
           END-PERFORM.
           STOP RUN.
