/* Which program makes which system call, and how often? */
#pragma D option quiet
syscall:::entry { @[execname, probefunc] = count(); }
END { printa("%-10s %-20s %@d\n", @); }
