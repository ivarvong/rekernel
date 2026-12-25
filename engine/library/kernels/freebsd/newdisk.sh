# Runs in the machine, from /dev/md0: FreeBSD makes its own root disk with its own tools. A seed gives the same disk each time.
set -e; date -u 202701150800.00 >/dev/null; mount -t tmpfs tmpfs /tmp # the disk's date is what the clock starts at
newfs -n -u -L root /dev/vtbd0 >/dev/null; mount -t ufs -o async,noatime /dev/vtbd0 /mnt
cd /; pax -rw -X -pe . /mnt
sh /etc/rekernel.links
mtree -q -U -f /etc/rekernel.mtree -p /mnt >/dev/null || mtree -q -f /etc/rekernel.mtree -p /mnt
rm -f /mnt/etc/rekernel.* /mnt/etc/newdisk.sh /mnt/etc/newdata.sh /mnt/bin/pax; umount /mnt; fsck_ffs -n /dev/vtbd0 | tail -n 1; echo "the disk is made"
