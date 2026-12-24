# acks.sh always|everysec|no: counts up in Redis and says each number that Redis has confirmed. Started again, it first says what is left.
mkdir -p /data; redis-server --dir /data --appendonly yes --appendfsync $1 --save '' --daemonize no --logfile /data/log & sleep 0.2
until redis-cli ping 2>/dev/null | grep -q PONG; do sleep 0.05; done
echo "left $(redis-cli get n)"
[ -n "$2" ] && exit
i=0; while [ $i -lt 100 ]; do echo "ack $(redis-cli incr n)"; i=$((i + 1)); done
grep -i 'err\|fail' /data/log | tail -n 3
