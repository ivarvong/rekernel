#pragma D option quiet
#pragma D option dynvarsize=16m
/* What does the kernel do inside one fsync of Redis? Functions, and what stands behind each disk write. */
syscall::fsync:entry, syscall::fdatasync:entry /execname == "redis-server"/ { self->in = 1; self->t = timestamp; }
fbt:kernel:ffs_*:entry /self->in/ { @f[probefunc] = count(); }
io:::start /self->in/ { @s[stack(8)] = count(); }
syscall::fsync:return, syscall::fdatasync:return /self->in/ { self->in = 0; @t["ns in fsync"] = quantize(timestamp - self->t); }
dtrace:::END { printa("%-24s %@d\n", @f); printa(@s); printa(@t); }
