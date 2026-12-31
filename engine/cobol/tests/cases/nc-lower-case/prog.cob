       identification division.
       program-id. MixedCase.
       data division.
       working-storage section.
       01  Customer-Name     pic x(10) value "Ada".
       01  balance           Pic S9(5)v99 Value -12.5.
       01  edited-BALANCE    pic zz,zz9.99cr.
       Procedure Division.
       Main-Para.
           Display "Name " CUSTOMER-NAME.
           move BALANCE to Edited-Balance.
           display "Balance " edited-balance.
           Perform second-PARA.
           PERFORM Second-Para.
           if customer-NAME = "ADA" display "literals fold case"
           else display "literals keep case".
           stop run.
       SECOND-PARA.
           add 1 to Balance.
           display "Now " bALANCE.
