#pragma D option quiet
#pragma D option dynvarsize=16m
/* Which system calls does ls make, and how long does each take on the guest's clock? */
syscall:::entry /execname == "ls"/ { self->t = timestamp; }
syscall:::return /self->t/ { @n[probefunc] = count(); @ns[probefunc] = sum(timestamp - self->t); self->t = 0; }
dtrace:::END { printa("%-16s %@4d calls %@9d ns\n", @n, @ns); }
