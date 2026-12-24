# datasync.sh fdatasync|fsync: makes a file of 512 bytes and saves it with fsync, then adds 512 more, waits for the call named, says so, and again.
# datasync.sh look: how many are left.
[ "$1" = look ] && { echo "left $(($(stat -f %z /added) / 512 - 1))"; exit; }
add() { dd if=/bin/sh of=/added bs=512 count=1 seek=$1 conv=notrunc,$2 2>/dev/null || exit; }
add 0 fsync; i=0; while [ $i -lt 40 ]; do i=$((i + 1)); add $i $1; echo "ack $i"; done
