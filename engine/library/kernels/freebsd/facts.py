#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""kernel.json: what a host has to know about FreeBSD's kernel, from its symbols, its debug file (kernel-dbg.txz) and its source (src.txz).
  facts.py KERNEL KERNEL.debug SYS PROGRAMS > kernel.json     PROGRAMS: the programs on the root disk, one path a line, and behind a link's path where it leads       needs nm and gdb-multiarch"""
import hashlib, json, re, subprocess, sys
kernel, debug, src, programs = sys.argv[1:]
sym = {}
for l in subprocess.run(['nm', kernel], capture_output=True, text=True, check=True).stdout.splitlines():
    a, _, n = l.rpartition(' '); sym.setdefault(n, a.split()[0] if a.split() else '')
HOOKS = { # x0 and so on: what is in the registers at the first instruction of the function
    'exit': 'exit1',           # a process ends: x0 its thread, w1 the status, w2 the signal that killed it or 0
    'thread_exit': 'thread_exit', # a thread ends, the last one of a process too: it is the current thread
    'fork': 'vm_forkproc',     # x0 the parent's thread, x1 the child (struct proc, 0 if there is none), x2 the child's thread. It has a pid and hasn't run
    'exec': 'exec_setregs',    # a program starts: x0 its thread, x1 the image (image.execpath: its whole path, as text), x2 its stack pointer
    'panic': 'vpanic',         # x0 the format. Set the 32 bit word at symbols.cn_mute to 0 here, and the panic is on the console. Then the machine turns off
}
OFFSETS = '''pcpu.pc_curthread thread.td_tid thread.td_proc thread.td_name thread.td_frame thread.td_plist proc.p_list proc.p_threads proc.p_pid proc.p_state proc.p_flag proc.p_pptr proc.p_reaper proc.p_comm proc.p_args
proc.p_textvp proc.p_textdvp proc.p_binname proc.p_fd proc.p_pd proc.p_vmspace proc.p_xexit proc.p_xsig pwddesc.pd_pwd pwd.pwd_cdir pwd.pwd_rdir pwd.pwd_jdir
vnode.v_type vnode.v_mount vnode.v_vflag vnode.v_cache_dst vnode.v_cache_dd namecache.nc_dst namecache.nc_dvp namecache.nc_flag namecache.nc_nlen namecache.nc_name mount.mnt_vnodecovered mount.mnt_rootvnode
image_params.execpath image_params.proc trapframe.tf_sp trapframe.tf_elr trapframe.tf_spsr trapframe.tf_x
vmspace.vm_map vm_map.root vm_map.header vm_map_entry.left vm_map_entry.right vm_map_entry.start vm_map_entry.end vm_map_entry.object vm_map_entry.offset vm_object.type vm_object.handle vm_object.backing_object vm_object.backing_object_offset'''.split()
q = [a for f in OFFSETS for s, m in [f.split('.')] for a in ('-ex', f'print (long)&((struct {s} *)0)->{m}')]
out = subprocess.run(['gdb-multiarch', '-batch', *q, debug], capture_output=True, text=True).stdout
off = dict(zip(OFFSETS, map(int, re.findall(r'^\$\d+ = (\d+)', out, re.M)))); assert len(off) == len(OFFSETS), out
define = lambda f, n: int(re.search(rf'^#define\s+{n}\s+(0x[0-9a-f]+|\d+)', open(f'{src}/{f}').read(), re.M)[1], 0)
off |= {'VV_ROOT': define('sys/vnode.h', 'VV_ROOT'), 'NCF_ISDOTDOT': define('kern/vfs_cache.c', 'NCF_ISDOTDOT')}
env = ['vfs.root.mountfrom=ufs:/dev/vtbd0', 'vfs.root.mountfrom.options=noatime', 'init_script=/.rekernel/init', 'init_shell=/.rekernel/sh', 'boot_mute=YES', 'kern.log_console_output=0', 'kern.panic_reboot_wait_time=0', 'kern.sched.idlespins=0', 'kern.maxphys=131072']
DIFFERS = {
    'powerCut': "FreeBSD's UFS doesn't ask the disk to flush its cache, not even for fsync(). The one flush in its source is for the journal of soft updates, and that is off by default. The disk here has such a cache, so a power cut can lose what a program was told is safe. { mode: \"keep\" } is a disk without one. unflushed() counts every write that the disk may lose, and `flush` in faults.disk has nothing to slow down",
    'disk': "The empty disk has UFS, and an image has to have UFS2",
    'files': 'The programs of a machine without a root are those of FreeBSD, in place of busybox. Yours have to be built for FreeBSD',
}
# Random numbers. Fortuna (sys/dev/random/fortuna.c): the hash of its first pool and its key, 32 bytes each, the key at input[4] of ChaCha's state. arc4rand() (sys/libkern/arc4random.c),
# from which addresses and ports come, has a key of its own that it keeps for up to 300 seconds. It is in the first of its instances: one for each processor, and there is one.
assert re.search(r'^bool random_chachamode __read_frequently = true;', open(f'{src}/dev/random/hash.c').read(), re.M), "Fortuna's key is another cipher's"
def where(e): return re.search(r'= (0x[0-9a-f]+)', subprocess.run(['gdb-multiarch', '-batch', '-ex', f'print/x (long)({e})', debug], capture_output=True, text=True).stdout)[1]
LUCK = [{'at': where('&fortuna_state.fs_pool[0].fsp_hash'), 'bytes': 32}, {'at': where('&fortuna_state.fs_key.chacha.input[4]'), 'bytes': 32}, {'at': where('&chacha20inst'), 'bytes': 32, 'through': int(where('&((struct chacha20_s *)0)->ctx.input[4]'), 16)}]
lines = [l for l in open(programs).read().split('\n') if l]
print(json.dumps({'os': 'freebsd', 'name': 'FreeBSD 14.5-RELEASE', 'files': {'machine': 'machine.wasm', 'kernel': 'kernel', 'dtb': 'machine.dtb', 'root': 'root.pages', 'data': 'data.pages'}, 'sha256': hashlib.sha256(open(kernel, 'rb').read()).hexdigest(),
    'args': env, 'memory': 128, 'least': 64, 'uart': {'burst': 128, 'gap': 200000}, 'onPanic': ['0x' + sym['cn_mute'], 0],
    'pool': LUCK,
    'hooks': {k: '0x' + sym[f] for k, f in HOOKS.items()}, 'symbols': {n: '0x' + sym[n] for n in ('rootvnode',)}, 'offsets': off, 'programs': [l for l in lines if ' ' not in l], 'links': dict(l.split(' ') for l in lines if ' ' in l),
    'differs': DIFFERS}, indent='\t'))
