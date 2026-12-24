/* Every kernel function on the way of one read, with its result. */
#pragma D option flowindent
syscall::getdents*:entry /pid == $target/ { self->in = 1; }
fbt:::entry /self->in/ { }
fbt:::return /self->in/ { trace(arg1); }
syscall::getdents*:return /self->in/ { self->in = 0; exit(0); }
