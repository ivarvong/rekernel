       >>SOURCE FORMAT IS FREE
program-id. planets.
data division.
working-storage section.
01 planet-data value "MERCURY 0580VENUS   1082EARTH   1496MARS    2279JUPITER 7785".
   05 planet occurs 5 times indexed by px.
      10 p-name pic x(8).
      10 p-dist pic 9(3)v9.
01 wanted pic x(8).
01 dist-ed pic zz9.9.
01 i pic 9.
procedure division.
main section.
    move "EARTH" to wanted perform look-up
    move "PLUTO" to wanted perform look-up
    perform varying i from 1 by 1 until i > 5
        move p-dist(i) to dist-ed
        evaluate true
            when p-dist(i) < 100 display function trim(p-name(i)) " is near: " dist-ed
            when p-dist(i) < 200 display function trim(p-name(i)) " is in the middle: " dist-ed
            when other display function trim(p-name(i)) " is far: " dist-ed
        end-evaluate
    end-perform
    stop run.
look-up section.
    set px to 1
    search planet
        at end display "no " wanted
        when p-name(px) = wanted display wanted " found at " p-dist(px)
    end-search.
