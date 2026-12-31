>>SOURCE FORMAT FREE
identification division.
program-id. temperatures.
data division.
working-storage section.
01 readings value "071068075080079077072".
   05 reading pic 9(3) occurs 7 times.
01 hottest pic 9(3) value 0.
01 day-of-hottest pic 9.
01 d pic 9.
01 heat-sum pic 9(5) value 0.
01 average pic zz9.9.
procedure division.
main.
    perform varying d from 1 by 1 until d > 7
        add reading(d) to heat-sum
        if reading(d) > hottest
            move reading to hottest
            move d to day-of-hottest
        end-if
    end-perform
    compute average rounded = heat-sum / 7
    display "average " average
    display "hottest " hottest " on day " day-of-hottest
    stop run.
