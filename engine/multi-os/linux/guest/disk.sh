mount -t ext4 /dev/vda /mnt || exit 1
ip link set lo up; mkdir -p /mnt/redis; cd /mnt/redis
redis-server --port 6379 --dir /mnt/redis --save "" --appendonly yes --appendfsync always --daemonize yes --logfile /tmp/r.log >/dev/null
until redis-cli ping 2>/dev/null | grep -q PONG; do [ $((t=t+1)) -gt 200 ] && break; done
echo "disk before: $(redis-cli get balance) $(sqlite3 /mnt/a.db 'select sum(v) from t' 2>&1)"
echo "mark write"
echo "set: $(redis-cli set balance ${NEW:-100} 2>&1)"; echo "again: $(redis-cli set other 1 2>&1)"
sqlite3 /mnt/a.db "create table if not exists t(v); insert into t values(7);" 2>&1; echo "sqlite: $?"
echo "disk now: $(redis-cli get balance) $(sqlite3 /mnt/a.db 'select sum(v) from t' 2>&1)"
redis-cli shutdown nosave 2>/dev/null; cat /tmp/r.log | tail -5; cd /; umount /mnt; dmesg | grep -iE 'ext4|I/O|vda' | tail -8
