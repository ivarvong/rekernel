ip link set lo up
redis-server --save "" --appendonly no --port 6379 --daemonize yes --logfile /tmp/r.log >/dev/null
until redis-cli ping 2>/dev/null | grep -q PONG; do :; done
echo "trial on"
for w in a b c d; do ( for i in 1 2 3 4 5 6; do redis-cli rpush l $w$i >/dev/null; done; for i in 1 2 3; do echo $w$i >> /tmp/f; done ) & done; wait
echo "order $(redis-cli lrange l 0 -1 | tr '\n' ' ')"; echo "file $(tr '\n' ' ' < /tmp/f)"
echo "luck $(redis-cli info server | grep run_id | tr -d '\r')"
sqlite3 /tmp/x.db "create table t(a integer primary key, b); insert into t(b) select hex(randomblob(4)) from (values(1),(2),(3)); select 'rows '||group_concat(b) from t;"
