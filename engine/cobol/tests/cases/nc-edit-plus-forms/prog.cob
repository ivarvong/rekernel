       IDENTIFICATION DIVISION.
       PROGRAM-ID. PLUSES.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  G1      PIC +ZZZ,ZZ9.9.
       01  G2      PIC +***,**9.9.
       01  G3      PIC $ZZ,ZZ9.99+.
       01  G4      PIC ++,+++.++.
       01  G5      PIC +$$,$$9.99.
       01  G6      PIC $$$,$$9.99+.
       01  V-IN    PIC S9(6)V9(3).
       PROCEDURE DIVISION.
       MAIN.
           MOVE 4321.987 TO V-IN. PERFORM FORMAT-ALL.
           MOVE -4321.987 TO V-IN. PERFORM FORMAT-ALL.
           MOVE -0.05 TO V-IN. PERFORM FORMAT-ALL.
           MOVE 0 TO V-IN. PERFORM FORMAT-ALL.
           STOP RUN.
       FORMAT-ALL.
           COMPUTE G1 ROUNDED = V-IN.
           COMPUTE G2 ROUNDED = V-IN.
           COMPUTE G3 ROUNDED = V-IN.
           COMPUTE G4 ROUNDED = V-IN.
           COMPUTE G5 ROUNDED = V-IN.
           COMPUTE G6 ROUNDED = V-IN.
           DISPLAY V-IN.
           DISPLAY "  [" G1 "] [" G2 "] [" G3 "]".
           DISPLAY "  [" G4 "] [" G5 "] [" G6 "]".
