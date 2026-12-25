#!/bin/sh
# SPDX-License-Identifier: MIT
# image.sh ROOT OUT.iso: FreeBSD's files (unpack.py) and those of this folder, on an image that FreeBSD starts from to make the disks.
cd "$(dirname "$0")"; r=/.rekernel
exec python3 -I root.py "$1" "$2" rc:/etc/rc:0644 newdisk.sh:/etc/newdisk.sh:0644 newdata.sh:/etc/newdata.sh:0644 \
	fstab:/etc/fstab:0644 root/init:$r/init:0755 root/agent:$r/agent:0644 "$1/rescue/rescue:$r/rescue:0555" "$1/usr/bin/base64:$r/base64:0555"
