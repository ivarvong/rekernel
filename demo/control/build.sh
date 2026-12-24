#!/bin/sh
# SPDX-License-Identifier: MIT
# Builds libsqlite3.so.br: SQLite 3.45.1 with stale.patch, for arm64. On Ubuntu 24.04, after
#   apt-get install gcc gcc-13-aarch64-linux-gnu libc6-dev-arm64-cross make tcl git patch brotli
# The options are those that Ubuntu's own library reports with "pragma compile_options". The demo runs the file that is
# in the repository, so you need this only to check it. The source is SQLite's own repository, as its developers keep it on GitHub,
# at version 3.45.1 (source id e876e51a0ed5c5b3...). SQLite's configure and make put it into one file, sqlite3.c.
set -eu
here=$(cd "$(dirname "$0")" && pwd); work=$(mktemp -d); cd "$work"
git init -q sqlite; git -C sqlite fetch -q --depth 1 https://github.com/sqlite/sqlite.git 189e44dfecdc7868bb860dfb5d98eab371318c37; git -C sqlite checkout -q FETCH_HEAD
mkdir one; (cd one && ../sqlite/configure --enable-update-limit && make sqlite3.c) > make.log 2>&1 || { tail -20 make.log; exit 1; }
# git keeps one small file of the source without its last line break. SQLite notes that in a comment, which goes here.
sed '21s/ with changes in files:$/./; 22,23d' one/sqlite3.c > sqlite3.c
echo "a760118a161b77a79dd9acdd16af324ed059e70d1e7571c504966fc2e40712cc  sqlite3.c" | sha256sum -c
patch -s sqlite3.c "$here/stale.patch"
aarch64-linux-gnu-gcc-13 -O2 -fPIC -shared -s -w -DSQLITE_THREADSAFE=1 -DSQLITE_ENABLE_COLUMN_METADATA -DSQLITE_ENABLE_DBSTAT_VTAB -DSQLITE_ENABLE_FTS3 \
	-DSQLITE_ENABLE_FTS3_PARENTHESIS -DSQLITE_ENABLE_FTS3_TOKENIZER -DSQLITE_ENABLE_FTS4 -DSQLITE_ENABLE_FTS5 \
	-DSQLITE_ENABLE_LOAD_EXTENSION -DSQLITE_ENABLE_MATH_FUNCTIONS -DSQLITE_ENABLE_PREUPDATE_HOOK \
	-DSQLITE_ENABLE_RTREE -DSQLITE_ENABLE_SESSION -DSQLITE_ENABLE_STMTVTAB -DSQLITE_ENABLE_UNLOCK_NOTIFY \
	-DSQLITE_LIKE_DOESNT_MATCH_BLOBS -DSQLITE_SECURE_DELETE -DSQLITE_SOUNDEX -DSQLITE_USE_URI \
	-DSQLITE_MAX_VARIABLE_NUMBER=250000 -DSQLITE_MAX_SCHEMA_RETRY=25 -DHAVE_ISNAN \
	-Wl,-soname,libsqlite3.so.0 -o libsqlite3.so sqlite3.c -lm
sha256sum libsqlite3.so
brotli -d -c "$here/libsqlite3.so.br" | cmp - libsqlite3.so && echo "the same as in the repository" || { brotli -f -q 11 -o "$here/libsqlite3.so.br" libsqlite3.so; echo "libsqlite3.so.br written"; }
