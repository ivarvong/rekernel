# SPDX-License-Identifier: MIT
# Waits for one command from the console, as ../freebsd/rc does on the other system.
ip link set lo up; mkdir -p /data; cd /data; echo "a secret" > /data/secret; stty -echo; echo READY; read -r C; sh -c "$C"; echo "exit $?"
