# Redis on FreeBSD: writes with appendfsync always, several clients at once, a kill, and what is there afterwards.
mkdir -p /data; cd /data
R="redis-server --dir /data --appendonly yes --appendfsync always --save '' --daemonize no --enable-debug-command local --logfile /data/log"
sh -c "$R" & sleep 0.3
until redis-cli ping >/dev/null 2>&1; do sleep 0.05; done
redis-cli ping; redis-cli set greeting hello; redis-cli eval 'return redis.call("get", KEYS[1]) .. " from Lua " .. tostring(math.sqrt(2))' 1 greeting
for c in a b c d; do (for i in 1 2 3 4 5 6 7 8 9 10; do echo "INCR n"; echo "RPUSH order $c$i"; done | redis-cli >/dev/null) & P="$P $!"; done; wait $P
echo "n = $(redis-cli get n)"; redis-cli lrange order 0 -1 | tr '\n' ' '; echo; redis-cli debug digest
kill -9 $(pgrep redis-server) 2>/dev/null || killall -9 redis-server; sleep 0.1
sh -c "$R" & sleep 0.3; until redis-cli ping >/dev/null 2>&1; do sleep 0.05; done
echo "after a kill: n = $(redis-cli get n), $(redis-cli llen order) in order"; redis-cli debug digest; redis-cli shutdown nosave
