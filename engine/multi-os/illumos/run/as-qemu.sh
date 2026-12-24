#!/bin/sh
# SPDX-License-Identifier: MIT
# as-qemu.sh plain|dtrace "command": the same image and command in QEMU and in our machine; says whether both print the same.   ILLUMOS=WORK sh as-qemu.sh dtrace 'dtrace -s /scripts/calls.d -c "ls /"'
set -eu; H=$(cd "$(dirname "$0")" && pwd); W=${ILLUMOS:?the folder that build.sh made}; T=$(mktemp -d); mkfifo "$T/in"
case $1 in plain) m=128;; dtrace) m=160;; *) exit 1;; esac
# Ours ends with one line of JSON. QEMU gets the command when the shell is ready, and "exit" when it has said how it ended.
only() { tr -d '\r' | sed '1,/^READY$/d;/^exit 0/,$d'; }
node "$H/one.mjs" "$1" "$2" | only > "$T/ours" & ours=$!
"$H/../kernel/run.sh" "$W/$1.img" $m 300 < "$T/in" > "$T/raw" 2>&1 & qemu=$!
exec 3> "$T/in"; said() { n=0; until grep -aq "$1" "$T/raw"; do n=$((n + 1)); [ $n -lt 1400 ] || { cat "$T/raw"; exit 1; }; sleep 0.2; done; }
said '^READY'; printf '%s\n' "$2" >&3; said '^= [0-9]'; echo exit >&3; exec 3>&-; wait $ours; wait $qemu || true; only < "$T/raw" > "$T/qemu"
diff "$T/ours" "$T/qemu" && echo "the same, $(grep -c . "$T/ours") lines"
