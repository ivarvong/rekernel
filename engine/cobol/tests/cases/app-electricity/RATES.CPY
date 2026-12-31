000100*    RATES AS OF JULY 1                                           ELECTRIC
000200 01  RATE-TABLE.                                                  ELECTRIC
000300     05  FILLER PIC X(10) VALUE "0010005210".                     ELECTRIC
000400     05  FILLER PIC X(10) VALUE "0020007835".                     ELECTRIC
000500     05  FILLER PIC X(10) VALUE "0070009120".                     ELECTRIC
000600     05  FILLER PIC X(10) VALUE "9999912550".                     ELECTRIC
000700 01  FILLER REDEFINES RATE-TABLE.                                 ELECTRIC
000800     05  TIER                OCCURS 4 TIMES.                      ELECTRIC
000900         10  TIER-SIZE       PIC 9(5).                            ELECTRIC
001000         10  TIER-RATE       PIC V9(5).                           ELECTRIC
001100 01  FLAT-RATES.                                                  ELECTRIC
001200     05  MINIMUM-CHARGE      PIC 9(3)V99  VALUE 6.75.             ELECTRIC
001300     05  COMMERCIAL-FIXED    PIC 9(3)V99  VALUE 25.00.            ELECTRIC
001400     05  COMMERCIAL-RATE     PIC V9(5)    VALUE .08333.           ELECTRIC
