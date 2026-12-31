>>SOURCE FORMAT FREE
program-id. sieve.
data division.
working-storage section.
01  limit-n             constant as 1000.
01  sieve-area.
    02  flag            pic 9 occurs 1000 times indexed by fx.
        88  is-prime    value 1.
        88  composite   value 0.
01  n                   pic 9(5) comp-5.
01  mult-n            pic 9(9) comp-5.
01  prime-table.
    02  prime-count     pic 9(4) comp-5 value 0.
    02  prime           pic 9(5) comp-5 occurs 200 times.
01  twins               pic 9(4) value 0.
01  biggest-gap         pic 9(4) value 0.
01  gap-from            pic 9(4).
01  gap                 pic 9(4).
01  col-n                 pic 99 value 0.
01  shown               pic zzz9.
01  subject-list.
    02                  pic 9(9) value 360.
    02                  pic 9(9) value 997.
    02                  pic 9(9) value 999999.
    02                  pic 9(9) value 123456789.
    02                  pic 9(9) value 1.
    02                  pic 9(9) value 131072.
01  redefines subject-list.
    02  subject         pic 9(9) occurs 6.
01  s                   pic 9.
01  rest-n              pic 9(9).
01  quotient-n          pic 9(9).
01  remainder-n         pic 9(9).
01  exponent            pic 99.
01  text-out            pic x(60).
01  text-ptr            pic 99.
01  num-out             pic z(8)9.
01  lead                pic 99.
procedure division.
    initialize sieve-area replacing numeric data by 1
    set composite(1) to true
    perform varying n from 2 by 1 until n * n > limit-n
        if is-prime(n)
            compute mult-n = n * n
            perform until mult-n > limit-n
                set composite(mult-n) to true
                add n to mult-n
            end-perform
        end-if
    end-perform
    perform varying fx from 1 by 1 until fx > limit-n
        if is-prime(fx)
            add 1 to prime-count
            set n to fx
            move n to prime(prime-count)
        end-if
    end-perform
    display "primes up to 1000: " prime-count
    display "first and last: " prime(1) " " prime(prime-count)
    perform varying n from 1 by 1 until n > 25
        move prime(n) to shown
        display shown with no advancing
        add 1 to col-n
        if col-n = 10
            display space
            move 0 to col-n
        end-if
    end-perform
    display " |"
    perform varying n from 2 by 1 until n > prime-count
        compute gap = prime(n) - prime(n - 1)
        if gap = 2 add 1 to twins end-if
        if gap > biggest-gap
            move gap to biggest-gap
            move prime(n - 1) to gap-from
        end-if
    end-perform
    display "twin pairs: " twins
    display "largest gap: " biggest-gap " after " gap-from
    perform factorize varying s from 1 by 1 until s > 6
    stop run.

factorize.
    move subject(s) to rest-n
    move spaces to text-out
    move 1 to text-ptr
    perform varying n from 1 by 1
            until n > prime-count or rest-n = 1
        move 0 to exponent
        perform until exit
            divide rest-n by prime(n) giving quotient-n remainder remainder-n
            if remainder-n not = 0 exit perform end-if
            move quotient-n to rest-n
            add 1 to exponent
        end-perform
        if exponent > 0
            move prime(n) to num-out
            perform append-number
            if exponent > 1
                string "^" delimited by size into text-out pointer text-ptr
                move exponent to num-out
                perform append-number
            end-if
            string " " delimited by size into text-out pointer text-ptr
        end-if
    end-perform
    if rest-n > 1
        string "rest " delimited by size into text-out pointer text-ptr
        move rest-n to num-out
        perform append-number
    end-if
    display subject(s) " = " text-out.

append-number.
    move 0 to lead
    inspect num-out tallying lead for leading spaces
    string num-out(lead + 1:) delimited by size into text-out pointer text-ptr.
