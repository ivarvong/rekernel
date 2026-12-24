mount -t ext4 /dev/vda /mnt || exit 1
mkdir -p /mnt/b; cp /bin/busybox /mnt/b/busybox1; cp /spaces /mnt/b/s; cp /bin/busybox /mnt/b/busybox2; printf 'x%.0s' $(seq 64) >> /mnt/b/busybox2; cp /usr/lib/libcrypto.so.3 /lib/ld-musl-aarch64.so.1 /mnt/b/ 2>/dev/null; sync
for i in 1 2 3 4 5 6; do echo 3 > /proc/sys/vm/drop_caches; /mnt/b/busybox1 sha256sum /mnt/b/* | /mnt/b/busybox2 md5sum; /mnt/b/s 3 4; dd if=/dev/zero of=/mnt/z bs=64k count=100 2>/dev/null; rm /mnt/z; done
umount /mnt; dmesg | grep -iE 'error|oops|bad' | head
