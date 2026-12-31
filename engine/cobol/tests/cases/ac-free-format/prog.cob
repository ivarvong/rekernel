       >>SOURCE FORMAT IS FREE
identification division.
program-id. acfree.
data division.
working-storage section.
01 celsius      pic s9(3).
01 fahrenheit   pic -(4)9.9.
01 raw-in       pic x(10).
01 how-many     pic 9 value 0.
procedure division.
*> convert until a blank line
perform until exit
  accept raw-in
  if raw-in = spaces exit perform end-if
  add 1 to how-many
  compute celsius = function numval(raw-in)
  compute fahrenheit rounded = celsius * 9 / 5 + 32
  display function trim(raw-in) " C = " function trim(fahrenheit) " F"   *> trimmed
end-perform
display how-many " converted"
goback.
