#
# This file and its contents are supplied under the terms of the
# Common Development and Distribution License ("CDDL"), version 1.0.
# You may only use this file in accordance with the terms of version
# 1.0 of the CDDL.
#
# A full copy of the text of the CDDL should have accompanied this
# source.  A copy of the CDDL is also available via the Internet at
# http://www.illumos.org/license/CDDL.
#
"""Install the headers of the gate as "make install_h" would, for aarch64."""
import os, re, shutil, subprocess, sys
from mk import Mk

SRC, OUT, OVL = sys.argv[1:4]
INC = os.path.join(OUT, 'usr/include')
GEN = OUT + '-gen'
log = []

def ov(p):
    p = os.path.normpath(p)
    o = os.path.join(OVL, os.path.relpath(p, SRC))
    return o if os.path.exists(o) else p

def put(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    data = open(ov(src), 'rb').read()
    if os.path.exists(dst) and open(dst, 'rb').read() == data:
        return
    with open(dst, 'wb') as f:
        f.write(data)

def generate(d, name):
    """The few headers that a makefile generates."""
    g = os.path.join(GEN, os.path.relpath(d, SRC), name)
    if os.path.exists(g):
        return g
    os.makedirs(os.path.dirname(g), exist_ok=True)
    rel = os.path.relpath(os.path.join(d, name), SRC)
    cs = SRC + '/uts/common'
    if rel == 'uts/common/sys/priv_const.h':
        subprocess.check_call('awk -f %s/os/privs.awk < %s/os/priv_defs -v privhfile=%s' % (cs, cs, g), shell=True)
    elif rel == 'uts/common/sys/priv_names.h':
        subprocess.check_call('awk -f %s/os/privs.awk < %s/os/priv_defs -v pubhfile=%s' % (cs, cs, g), shell=True)
    elif rel == 'uts/common/sys/usb/usbdevs.h':
        subprocess.check_call('awk -f %s/io/usb/usbdevs2h.awk %s/io/usb/usbdevs -H > %s' % (cs, cs, g), shell=True)
    elif name.endswith('.h'):
        x = os.path.join(d, name[:-2] + '.x')
        if name == 'gssd_prot.h': x = os.path.join(d, 'gssd.x')
        if not os.path.exists(x):
            return None
        # rpcgen of the gate, built for this host; the flags of the makefiles
        fl = {'pmap_prot.h': ['-M'], 'rpcb_prot.h': ['-M'], 'nlm_prot.h': ['-C', '-M'],
              'sm_inter.h': ['-C', '-M'], 'nsm_addr.h': ['-C', '-M'], 'idmap_prot.h': ['-C', '-M', '-N'],
              'gssd_prot.h': ['-C', '-M'], 'rwall.h': ['-C', '-M']}.get(name, ['-C'])
        me = os.path.dirname(os.path.abspath(__file__))
        r = subprocess.run([os.path.join(os.path.dirname(OUT), 'hosttools/bin/rpcgen'), '-Y', me + '/cppdir'] + fl
                           + ['-h', os.path.basename(x)], cwd=os.path.dirname(x), capture_output=True, text=True)
        if r.returncode:
            log.append('rpcgen failed: %s: %s' % (rel, r.stderr.strip()[:200]))
            return None
        t = r.stdout
        if name == 'nis.h':
            g2 = os.path.join(GEN, 'nis_clnt.h')
            k = t[:t.index('EDIT_START')].rindex('\n') + 1
            open(g2, 'w').write(t[k:].replace('_3_svc', '_svc').replace('_3', '_clnt'))
            t = t[:k]
        open(g, 'w').write(t)
    else:
        return None
    return g

def install(mkpath):
    m = Mk(SRC, mkpath, overlay=OVL)
    d = m.dir
    want = []
    for name in list(m.v):
        # every macro that names files under $(ROOT)/usr/include
        if not re.search(r'HDR|INCL', name) or 'CHECK' in name or 'DIR' in name:
            continue
        for w in m.words(name):
            if w.startswith('@ROOT@/usr/include/') and w.endswith(('.h', '.x')):
                want.append(w)
    # pattern rules  $(DIR)/%: sub/%
    pats = []
    for t, p, r in m.rules:
        for tt in m.x(t).split():
            if tt.startswith('@ROOT@/usr/include/') and '%' in tt:
                pats.append((tt, m.x(p).split()))
    n = 0
    for w in dict.fromkeys(want):
        dst = os.path.join(INC, w[len('@ROOT@/usr/include/'):])
        done = False
        for tt, pre in pats:
            a, b = tt.split('%', 1)
            if w.startswith(a) and w.endswith(b):
                stem = w[len(a):len(w)-len(b)] if b else w[len(a):]
                for pp in pre:
                    if '%' not in pp: continue
                    s = pp.replace('%', stem)
                    s = s if os.path.isabs(s) else os.path.join(d, s)
                    if not os.path.exists(ov(s)):
                        s = generate(os.path.normpath(os.path.dirname(s)), os.path.basename(s)) if stem.count('/') == 0 else None
                        if not s: continue
                    put(s, dst); done = True; n += 1
                    break
            if done: break
        if not done:
            log.append('%s: no source for %s' % (os.path.relpath(mkpath, SRC), w))
    return n

def main():
    n = install(SRC + '/head/Makefile')
    for l, t in (('errno_iso.h', '../errno.h'), ('float_iso.h', '../float.h'), ('iso646_iso.h', '../iso646.h')):
        p = os.path.join(INC, 'iso', l)
        if not os.path.islink(p):
            if os.path.exists(p): os.unlink(p)
            os.symlink(t, p)
    u = Mk(SRC, SRC + '/uts/Makefile', overlay=OVL)
    for d in u.words('HDRDIRS') + ['armv8/sys']:
        p = '%s/uts/%s/Makefile' % (SRC, d)
        if os.path.exists(p):
            n += install(p)
        else:
            log.append('no makefile: uts/%s' % d)
    L = Mk(SRC, SRC + '/lib/Makefile', overlay=OVL)
    for d in L.words('HDRSUBDIRS'):
        p = '%s/lib/%s/Makefile' % (SRC, d)
        if os.path.exists(p):
            try:
                n += install(p)
            except Exception as e:
                log.append('lib/%s: %r' % (d, e))
    n += install(SRC + '/cmd/sgs/include/Makefile') if os.path.exists(SRC + '/cmd/sgs/include/Makefile') else 0
    print('installed', n, 'headers')
    open(OUT + '.log', 'w').write('\n'.join(log) + '\n')
    print(len(log), 'notes in', OUT + '.log')
main()
