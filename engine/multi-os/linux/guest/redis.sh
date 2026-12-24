ip link set lo up
redis-server --save "" --appendonly no --port 6379 --daemonize yes --logfile /tmp/r.log >/dev/null
until redis-cli ping 2>/dev/null | grep -q PONG; do :; done
redis-cli info server | grep -E 'redis_version|os:|run_id'
redis-cli set k hello; redis-cli incrby n 41; redis-cli incr n; redis-cli eval 'return redis.call("get","k")..#ARGV' 0 a b
for i in 1 2 3; do redis-cli rpush l$i $(seq 1 50) & done; wait
redis-cli srandmember none; redis-cli sadd s a b c d e f g h; redis-cli srandmember s 3 | tr '\n' ' '; echo
redis-benchmark -n 2000 -c 5 -t set,get -q 2>&1 | tr '\r' '\n' | grep requests
redis-cli info stats | grep total_commands; redis-cli shutdown nosave; tail -3 /tmp/r.log
