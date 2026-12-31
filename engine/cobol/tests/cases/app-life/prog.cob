>>source free
identification division.
program-id. game-of-life.
data division.
working-storage section.
78 rows-n value 10.
78 cols-n value 16.
01 grids.
   02 grid occurs 2 times.
      03 grid-row occurs 10 times.
         04 cell pic x occurs 16 times.
            88 alive value "#".
            88 dead value ".".
01 now-grid pic 9 value 1.
01 next-grid pic 9 value 2.
01 r pic s99 comp-5.
01 c pic s99 comp-5.
01 dr pic s9 comp-5.
01 dc pic s9 comp-5.
01 rr pic s99 comp-5.
01 cc pic s99 comp-5.
01 neighbours pic 9.
01 generation pic 999.
01 population pic 999.
01 births pic 999.
01 deaths pic 999.
01 first-grid pic x(160).
01 steady pic x value "n".
procedure division.
main.
    move all "." to grids
    move ".#." to grid-row(1, 1)(1:3)
    move "..#" to grid-row(1, 2)(1:3)
    move "###" to grid-row(1, 3)(1:3)
    move "###" to grid-row(1, 7)(11:3)
    move "##" to grid-row(1, 9)(2:2)
    move "##" to grid-row(1, 10)(2:2)
    move grid(1) to first-grid
    perform show-grid
    perform varying generation from 1 by 1 until generation > 200 or steady = "y"
        perform next-generation
        if generation = 1 or 2 or 4 or 40
            display "generation " generation " births " births " deaths " deaths
            perform show-grid
        end-if
        if grid(now-grid) = first-grid
            display "back at the start in generation " generation
            move "y" to steady
        end-if
        if births = 0 and deaths = 0
            display "nothing changes after generation " generation
            move "y" to steady
        end-if
    end-perform
    perform show-grid
    stop run.

next-generation.
    move 0 to births deaths
    perform varying r from 1 by 1 until r > rows-n
            after c from 1 by 1 until c > cols-n
        perform count-neighbours
        evaluate true also neighbours
            when alive(now-grid, r, c) also 2 thru 3
                set alive(next-grid, r, c) to true
            when alive(now-grid, r, c) also any
                set dead(next-grid, r, c) to true
                add 1 to deaths
            when dead(now-grid, r, c) also 3
                set alive(next-grid, r, c) to true
                add 1 to births
            when other
                set dead(next-grid, r, c) to true
        end-evaluate
    end-perform
    move next-grid to now-grid
    compute next-grid = 3 - now-grid.

count-neighbours.
    move 0 to neighbours
    perform varying dr from -1 by 1 until dr > 1
            after dc from -1 by 1 until dc > 1
        if dr not = 0 or dc not = 0
            compute rr = function mod(r + dr - 1, rows-n) + 1
            compute cc = function mod(c + dc - 1, cols-n) + 1
            if alive(now-grid, rr, cc) add 1 to neighbours end-if
        end-if
    end-perform.

show-grid.
    move 0 to population
    inspect grid(now-grid) tallying population for all "#"
    perform varying r from 1 by 1 until r > rows-n
        display grid-row(now-grid, r)
    end-perform
    display "population " population.
