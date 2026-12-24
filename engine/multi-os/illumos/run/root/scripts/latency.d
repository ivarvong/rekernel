/* How long does each system call of a program take? */
#pragma D option quiet
syscall:::entry /pid == $target/ { self->t = timestamp; }
syscall:::return /self->t/ { @[probefunc] = quantize(timestamp - self->t); self->t = 0; }
END { printa("%s (ns)%@d\n", @); }
