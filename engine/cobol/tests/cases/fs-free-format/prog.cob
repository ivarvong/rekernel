       >>SOURCE FORMAT IS FREE
identification division.
program-id. freq.
environment division.
input-output section.
file-control.
  select text-in assign "poem.txt" organization line sequential file status fs.
data division.
file section.
fd text-in.
01 text-line pic x(60).
working-storage section.
77 fs pic xx.
77 alphabet-x pic x(26) value "abcdefghijklmnopqrstuvwxyz".
77 i pic 99.
77 n pic 999.
77 best pic 99 value 1.
01 counts.
  03 cnt pic 9(3) occurs 26 times value zero.
procedure division.
open input text-in
perform until fs <> "00"
  read text-in
    not at end
      inspect text-line converting "ABCDEFGHIJKLMNOPQRSTUVWXYZ" to alphabet-x
      perform varying i from 1 by 1 until i > 26
        move 0 to n
        inspect text-line tallying n for all alphabet-x(i:1)
        add n to cnt(i)
      end-perform
  end-read
end-perform
close text-in
perform varying i from 1 by 1 until i > 26
  if cnt(i) > 0
    display alphabet-x(i:1) cnt(i) " " no advancing
    if cnt(i) > cnt(best) move i to best end-if
  end-if
end-perform
display " "
display "most often: " alphabet-x(best:1)
goback.
