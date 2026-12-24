#!/bin/sh
# SPDX-License-Identifier: MIT
# GATE=GATE/usr/src mkroot.sh OUT [extra dir ...]: the root file system (ISO 9660 with Rock Ridge) out of OUT/root and the /etc files of the source tree
set -e
OUT=$1; shift; S=$OUT/tree/usr/src/uts/aarch64/os; I=$OUT/iso.$$; mkdir -p "$I/etc/security" "$I/boot/solaris" "$I/dev" "$I/devices" "$I/proc" "$I/system/contract" "$I/system/object" "$I/system/boot" "$I/tmp" "$I/var" "$I/sbin" "$I/usr" "$I/etc/devices" "$I/etc/svc/volatile" "$I/etc/dev"  "$I/lib"
cp -a "$OUT"/root/. "$I"/
for f in name_to_major driver_aliases driver_classes minor_perm name_to_sysnum path_to_inst dacf.conf; do [ -f $S/$f ] && cp $S/$f "$I/etc/$f"; done
[ -f $S/device_policy ] && cp $S/device_policy "$I/etc/security/device_policy"
python3 "$(dirname "$0")/mketc.py" "${GATE:?}" "$OUT/root" "$I/etc"
cp $S/bootenv.rc "$I/boot/solaris/bootenv.rc"; cat > "$I/etc/system" <<'S'
* The root is read-only, so there is nothing for fsflush to write back; the arm64 port counts a page of it as changed as
* soon as segmap maps it, and hsfs then prints "dirty HSFS page" for each.
set doiflush = 0
set dopageflush = 0
* The same goes for pageout, which measures its own speed after the boot by going over real pages.
set pageout_sampling = 0
set pageout_new_spread = 1000
S
 : > "$I/etc/mnttab"; mkdir -p "$I/etc/dfs"; : > "$I/etc/dfs/sharetab"
for d in "$@"; do cp -r "$d"/. "$I"/; done
python3 "$(dirname "$0")/mkiso.py" "$OUT/root.iso" "$I"

