/* What musl says of every name in a static program is that it isn't there. Blood's own profiler asks whether the process still has one thread, by glibc's name for that, and stays off without an answer. */
char __libc_single_threaded = 1;
void *dlsym(void *restrict h, const char *restrict n) { const char *w = "__libc_single_threaded"; (void)h; while (*w && *w == *n) w++, n++; return *w == *n ? &__libc_single_threaded : 0; }
