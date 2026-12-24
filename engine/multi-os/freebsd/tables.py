#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""What the watching needs to know about FreeBSD, read from its own source and its kernel's debug data.
  tables.py SYS kernel.full > freebsd.json      needs gdb-multiarch"""
import json, re, subprocess, sys
sysdir, kernel = sys.argv[1], sys.argv[2]
q = {'thread': ['td_tid', 'thread'], 'proc': ['td_proc', 'thread'], 'pid': ['p_pid', 'proc'], 'comm': ['p_comm', 'proc'], 'name': ['td_name', 'thread'], 'current': ['pc_curthread', 'pcpu']}
out = subprocess.run(['gdb-multiarch', '-batch'] + [a for f, s in q.values() for a in ('-ex', f'print (long)&((struct {s}*)0)->{f}')] + [kernel], capture_output=True, text=True).stdout
off = dict(zip(q, map(int, re.findall(r'\$\d+ = (\d+)', out)))); assert len(off) == len(q), out
calls = {}
for nr, kind, proto in re.findall(r'^(\d+)\s+AUE_\w+\s+(\S+)\s*\{(.*?)\n\t\}', open(sysdir + '/kern/syscalls.master').read(), re.S | re.M):
    m = re.search(r'(\w+)\(\s*(.*?)\s*\);', proto, re.S)
    if not m or int(nr) in calls: continue
    args = [re.sub(r'\s+', ' ', a.strip()) for a in m[2].split(',\n')]; names = [(re.search(r'(\w+)(\[[^]]*\])?$', a) or [0, f'arg{k}'])[1] for k, a in enumerate(args)] if args != ['void'] else []; keep = []
    for k, a in enumerate(args):
        if re.match(r'_In(_opt)?_z_', a) and '**' not in a: keep.append([k, 8])
        r = re.match(r'_(In|Out|Inout)(_opt)?_(reads|writes|updates)_bytes_(opt_)?\((\w+)\)', a)
        if r and r[5] in names: keep.append([k, names.index(r[5]) if r[1] == 'In' else 9])
    calls[int(nr)] = {'name': m[1], 'args': names, 'keep': [k for k in keep if k[0] < 7]}
errors = {int(n): e for e, n in re.findall(r'^#define\s+(E\w+)\s+(\d+)\b', open(sysdir + '/sys/errno.h').read(), re.M)}
json.dump({'os': 'freebsd', 'thread': [off['current'], off['thread']], 'process': [off['current'], off['proc'], off['pid']], 'comm': [off['current'], off['proc'], off['comm']], 'calls': calls, 'errors': errors}, sys.stdout, separators=(',', ':'))
