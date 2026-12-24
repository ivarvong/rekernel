#!/bin/sh
# The workloads, for any arm64 Alpine 3.25 with redis and sqlite. Needs /proc, /dev, a writable /tmp, and root for `ip`.
# Everything between "mark NAME start" and "mark NAME end" is timed from outside, by the host's clock.
# ONLY="awk1 sha" runs some of them. Default: all but awk2, which is awk1 100 times longer.
echo "mark shell"
ip link set lo up 2>/dev/null
uname -srm; cat /etc/alpine-release

w() { case " ${ONLY:-awk1 sha forks sqlite redis} " in *" $1 "*) echo "mark $1 start"; "do_$1" 2>&1; echo "mark $1 end";; esac; }

do_awk1() { busybox awk 'BEGIN{s=0;for(i=0;i<20000;i++)s+=sqrt(i);print s}'; }
do_awk2() { busybox awk 'BEGIN{s=0;for(i=0;i<2000000;i++)s+=sqrt(i);print s}'; }
do_sha() { head -c 8000000 /dev/zero | sha256sum; }
do_forks() { i=0 ok=0; while [ $i -lt 200 ]; do /bin/true && ok=$((ok + 1)); i=$((i + 1)); done; echo "$ok of 200"; }
do_sqlite() {
	sqlite3 -batch -list :memory: "create table t(id integer primary key, n int, s text);
begin;
with recursive c(i) as (select 1 union all select i+1 from c where i<5000) insert into t(n,s) select i*7%1000, 'row '||i from c;
commit;
select count(*), sum(n), sum(length(s)) from t;"
}
# Times what a client waits for: the server's start is in redis-start, the benchmark alone in redis, and the end in neither.
do_redis() {
	redis-benchmark -n 2000 -c 5 -t set,get -q | tr '\r' '\n' | grep requests
}

for x in awk1 awk2 sha forks sqlite; do w $x; done
case " ${ONLY:-redis} " in *" redis "*)
	echo "mark redis-start start"
	redis-server --save "" --appendonly no --port 6379 --daemonize yes --logfile /tmp/r.log >/dev/null
	until redis-cli ping 2>/dev/null | grep -q PONG; do :; done
	echo "mark redis-start end"
	w redis
	# 2000 SETs, 2000 GETs and nothing failed: the same on both sides, whatever the speed.
	redis-cli info commandstats | tr -d '\r' | sed -n 's/^cmdstat_\([sg]et\):calls=\([0-9]*\),.*failed_calls=\([0-9]*\).*/redis \1 calls=\2 failed=\3/p'
	redis-cli info stats | tr -d '\r' | grep -E '^total_error_replies:'
	redis-cli info server | tr -d '\r' | grep -E '^redis_version:'
	redis-cli shutdown nosave;;
esac
echo "mark all done"
