       IDENTIFICATION DIVISION.
       PROGRAM-ID. CPCOMM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       COPY "commented.cpy".
       PROCEDURE DIVISION.
       MAIN.
           DISPLAY "[" LONG-TEXT "]".
           DISPLAY "[" SHORT-TEXT "]".
           STOP RUN.
