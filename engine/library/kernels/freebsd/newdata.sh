# Runs in the machine, from /dev/md0: an empty data disk, as FreeBSD's newfs makes one without options but for the label and no .snap folder: UFS2, soft updates, no journal.
date -u 202701150800.00 >/dev/null; newfs -n -L data /dev/vtbd0 && fsck_ffs -n /dev/vtbd0 | tail -n 1 && echo "the disk is made"
