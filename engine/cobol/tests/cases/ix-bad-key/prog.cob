       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXBAD.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT KV ASSIGN "kv.idx" ORGANIZATION INDEXED
               ACCESS RANDOM RECORD KEY KEE.
       DATA DIVISION.
       FILE SECTION.
       FD  KV.
       01  KV-REC.
           02 KV-KEY      PIC X(2).
           02 KV-VALUE    PIC X(6).
       PROCEDURE DIVISION.
       MAIN.
           OPEN OUTPUT KV
           CLOSE KV
           STOP RUN.
