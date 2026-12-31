>>SOURCE FORMAT IS FREE
identification division.
program-id. plotter.
data division.
working-storage section.
01 angle pic s9(3)v9(6).
01 rad pic s9(3)v9(8).
01 value-1 pic s9v9(6).
01 value-2 pic s9v9(6).
01 plot-col pic s999.
01 plot-row pic x(61).
01 value-out pic -9.999.
01 degrees-out pic zz9.
01 cx usage comp-2.
01 cy usage comp-2.
01 zx usage comp-2.
01 zy usage comp-2.
01 zt usage comp-2.
01 iter pic 99.
01 py pic s99.
01 px pic s99.
01 shades pic x(12) value " .,:;+*%$#@&".
01 shade-no pic 99.
01 mandel-row pic x(50).
01 inside-count pic 9(4) value 0.
procedure division.
main-line.
    perform varying angle from 0 by 30 until angle > 360
        compute rad = angle * function pi / 180
        compute value-1 rounded = function sin(rad)
        compute value-2 rounded = function cos(rad * 2) * function exp(- rad / 3)
        move spaces to plot-row
        move ":" to plot-row(31:1)
        compute plot-col rounded = 31 + 25 * value-2
        move "o" to plot-row(plot-col:1)
        compute plot-col rounded = 31 + 25 * value-1
        move "*" to plot-row(plot-col:1)
        move angle to degrees-out
        move value-1 to value-out
        display degrees-out " " value-out " " plot-row
    end-perform
    perform varying py from -8 by 1 until py > 8
        perform varying px from 1 by 1 until px > 50
            compute cx = -2.1 + px * 0.0625
            compute cy = py * 0.125
            move 0 to zx zy
            perform varying iter from 0 by 1 until iter > 23
                if zx * zx + zy * zy > 4 exit perform end-if
                compute zt = zx * zx - zy * zy + cx
                compute zy = 2 * zx * zy + cy
                move zt to zx
            end-perform
            if iter > 23
                add 1 to inside-count
                move "#" to mandel-row(px:1)
            else
                compute shade-no = iter / 3 + 1
                move shades(shade-no:1) to mandel-row(px:1)
            end-if
        end-perform
        display mandel-row
    end-perform
    display "inside " inside-count
    goback.
