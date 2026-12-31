           WHEN 4 WHEN 6 WHEN 9 WHEN 11
               MOVE 30 TO ANS
           WHEN 2
               IF FUNCTION MOD(YR, 4) = 0
                   MOVE 29 TO ANS
               ELSE
                   MOVE 28 TO ANS
               END-IF
           WHEN 1 THRU 12
               MOVE 31 TO ANS
