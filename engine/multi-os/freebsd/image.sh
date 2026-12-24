#!/bin/sh
# SPDX-License-Identifier: MIT
# image.sh ROOT REDIS OUT.iso: the root's files with Redis (a folder that holds redis-server and redis-cli) and the scripts of this folder.
cd "$(dirname "$0")"
exec python3 rootfs.py "$1" "$3" rc:/etc/rc:0644 newdisk.sh:/etc/newdisk.sh:0644 $(for f in guest/*; do echo "$f:/root/${f#guest/}:0644"; done) "$2/redis-server:/usr/local/bin/redis-server" "$2/redis-cli:/usr/local/bin/redis-cli"
