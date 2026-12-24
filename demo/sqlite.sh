#!/bin/sh
# Two sqlite3 shells work on one database in WAL mode, with SQLite's default settings. One inserts 1,000 rows, each in a
# transaction of its own, and prints a row's number once SQLite has confirmed it. The other checkpoints, again and again.
# Both wait for locks. Then we ask SQLite whether the database is all right.
#
#   sh sqlite.sh 1000      does that 1,000 times without the machine: with your own sqlite3, on your own kernel
#
# In the machine, sqlite-init calls the same functions.
prepare() {
	i=0; while [ $i -lt 1000 ]; do i=$((i + 1)); echo "insert into t values ($i, zeroblob(900)); select $i;"; done > insert.sql
	i=0; while [ $i -lt 2000 ]; do i=$((i + 1)); echo "pragma wal_checkpoint;"; done > checkpoint.sql
}
create() {
	rm -f t.db*
	sqlite3 t.db "pragma journal_mode = wal; create table t (id integer primary key, body);" > /dev/null
}
race() {
	sqlite3 -bail -cmd ".timeout 10000" t.db < insert.sql > confirmed &
	sqlite3 -cmd ".timeout 10000" t.db < checkpoint.sql > checkpoints &
	wait
	rows=$(sqlite3 t.db "select count(*) from t" 2>&1 | tail -n 1 | sed 's/^Error.*stepping, //')
	check=$(sqlite3 t.db "pragma integrity_check(1)" 2>&1 | tail -n 1)
	case $rows in *[!0-9]*) ;; *) rows="$rows rows, integrity check: $check" ;; esac
	echo "$(tail -n 1 confirmed) rows confirmed. Afterwards: $rows"
}

if [ -n "$1" ]; then
	cd "$(mktemp -d -p /dev/shm 2> /dev/null || mktemp -d)" || exit 1
	echo "SQLite $(sqlite3 --version | cut -d' ' -f1), $1 runs in $PWD"
	prepare; n=0; bad=0
	while [ $n -lt "$1" ]; do
		n=$((n + 1)); create; r=$(race)
		[ "$r" = "1000 rows confirmed. Afterwards: 1000 rows, integrity check: ok" ] || { bad=$((bad + 1)); echo "run $n: $r"; }
	done
	echo "$bad of $n runs ended with a damaged database"
fi
