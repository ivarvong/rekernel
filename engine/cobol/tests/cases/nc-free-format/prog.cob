>>SOURCE FORMAT FREE
*> A free format program
identification division.
program-id. freely.
data division.
working-storage section.
01 counter pic 9(3) value 0.
01 long-text pic x(70) value "a literal on a line that is much longer than the seventy-two columns".
      01 indented pic x(5) value "hello".  *> trailing comment
procedure division.
main-paragraph.
display "start"
    perform 3 times
add 1 to counter
        display "counter " counter *> after a statement
    end-perform
display long-text
if counter = 3 and indented = "hello" then display "both" else display "not both" end-if
                                                                                display "far to the right"
move "star *> inside" to long-text
display long-text
display "joined " & "literals"
stop run.
