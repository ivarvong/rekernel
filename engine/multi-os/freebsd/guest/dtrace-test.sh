# FreeBSD's own DTrace, unmodified.
kldload dtraceall; dtrace -s calls.d -c 'ls /' 2>&1
dtrace -s fsync.d -o /tmp/fsync.txt & sleep 1; sh redis-test.sh; pkill -TERM dtrace; wait; cat /tmp/fsync.txt
