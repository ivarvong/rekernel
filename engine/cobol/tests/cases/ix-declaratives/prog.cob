       IDENTIFICATION DIVISION.
       PROGRAM-ID. IXDECL.
       ENVIRONMENT DIVISION.
       INPUT-OUTPUT SECTION.
       FILE-CONTROL.
           SELECT KV ASSIGN "decl.idx" ORGANIZATION INDEXED
               ACCESS DYNAMIC RECORD KEY KV-K FILE STATUS KS.
       DATA DIVISION.
       FILE SECTION.
       FD  KV.
       01  KV-REC.
           02 KV-K        PIC 9(3).
           02 KV-V        PIC X(4).
       WORKING-STORAGE SECTION.
       01  KS.
           02 KS-1        PIC 9.
           02 KS-2        PIC 9.
       01  OP             PIC X(8) VALUE "NONE".
       01  ERRS           PIC 99 VALUE 0.
       PROCEDURE DIVISION.
       DECLARATIVES.
       OUT-SECT SECTION.
           USE AFTER ERROR PROCEDURE OUTPUT.
       O-1.
           PERFORM NOTE-ERROR.
           DISPLAY "OUTPUT ERROR IN " OP " " KS.
       IO-SECT SECTION.
           USE AFTER EXCEPTION PROCEDURE ON I-O.
       I-1.
           PERFORM NOTE-ERROR.
           DISPLAY "I-O ERROR IN " OP " " KS.
           IF KS-1 = 2 DISPLAY "   KEY WAS " KV-K.
       NOTE-ERROR.
           ADD 1 TO ERRS.
       END DECLARATIVES.
       MAIN SECTION.
       M-1.
           OPEN OUTPUT KV.
           MOVE "001ABCD" TO KV-REC. MOVE "WRITE 1" TO OP. WRITE KV-REC.
           MOVE "001EFGH" TO KV-REC. MOVE "WRITE 2" TO OP. WRITE KV-REC.
           CLOSE KV.
           OPEN I-O KV.
           MOVE 1 TO KV-K. MOVE "READ 1" TO OP. READ KV.
           DISPLAY "GOT " KV-REC.
           MOVE 9 TO KV-K. MOVE "READ 9" TO OP. READ KV.
           MOVE "REWRITE" TO OP. REWRITE KV-REC.
           MOVE "INVALID" TO OP.
           DELETE KV INVALID KEY DISPLAY "INVALID KEY FIRST " KS.
           CLOSE KV.
           DISPLAY "ERRORS " ERRS.
           STOP RUN.
