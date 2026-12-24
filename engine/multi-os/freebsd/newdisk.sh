# Runs in the machine, from /dev/md0: FreeBSD makes its own root disk with its own tools. A seed gives the same disk each time.
set -e; mount -t tmpfs tmpfs /tmp
newfs -L root /dev/vtbd0 >/dev/null; mount -t ufs /dev/vtbd0 /mnt
cd /; pax -rw -X -pe . /mnt
mtree -q -U -f /etc/rekernel.mtree -p /mnt >/dev/null || mtree -q -f /etc/rekernel.mtree -p /mnt
rm /mnt/etc/rekernel.mtree; umount /mnt; fsck_ffs -n /dev/vtbd0 | tail -n 1; echo "the disk is made"
