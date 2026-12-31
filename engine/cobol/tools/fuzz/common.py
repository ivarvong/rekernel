# SPDX-License-Identifier: MIT
import sys,subprocess,os,re,random,tempfile,shutil
HERE=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); sys.path.insert(0,HERE+'/tools')
ROOT=os.environ.get('COBOL_ROOT',os.path.expanduser('~/w/root64')); ENV=["/usr/bin/env","-i","PATH=/usr/bin:/bin","HOME=/","LC_ALL=C","TZ=UTC"]
LIM=int(os.environ.get('LIM','200'))
COB=HERE+'/target/release/cob'
HEAD='>>SOURCE FORMAT FREE\nIDENTIFICATION DIVISION.\nPROGRAM-ID. P.\n%sDATA DIVISION.\nWORKING-STORAGE SECTION.\n'
def build(items,skip,common='',env=''):
    L=(HEAD%env+common).rstrip('\n').split('\n'); own=[None]*len(L)
    for part in (0,1):
        if part: L.append('PROCEDURE DIVISION.'); own.append(None); L.append('MAIN-P.'); own.append(None)
        for i,it in enumerate(items):
            if i in skip: continue
            if part: L.append(f'DISPLAY "#{i}"'); own.append(i)
            for l in it[part].split('\n'):
                if l.strip(): L.append(l); own.append(i)
            if part: L.append('.'); own.append(i)
    L+=['STOP RUN.']; own.append(None)
    return '\n'.join(L)+'\n',own
def native(items,**k):
    skip={}; d=tempfile.mkdtemp(dir=ROOT+'/w'); ins=d[len(ROOT):]
    try:
        while True:
            src,own=build(items,skip,**k); open(d+'/prog.cob','w',encoding='latin1').write(src)
            c=subprocess.run(['chroot',ROOT,*ENV,'sh','-c',f'cd {ins} && cobc -x -o prog.bin prog.cob'],capture_output=True)
            e=c.stderr.decode('latin1')
            if c.returncode==0: break
            new={}
            for m in re.finditer(r'prog\.cob:(\d+): error: (.*)',e):
                o=own[int(m[1])-1]
                if o is not None and o not in skip: new[o]=m[2]
            if not new: print(e[:3000]); sys.exit('native: cannot place error')
            skip.update(new)
        r=subprocess.run(['chroot',ROOT,*ENV,'sh','-c',f'cd {ins} && exec ./prog.bin'],capture_output=True,stdin=subprocess.DEVNULL,timeout=60)
        return r.stdout.decode('latin1'),skip,r.stderr.decode('latin1'),r.returncode
    finally: shutil.rmtree(d)
def ours(items,skip0,**k):
    skip={}; d=tempfile.mkdtemp()
    try:
        while True:
            src,own=build(items,{**skip,**skip0},**k); open(d+'/prog.cob','w',encoding='latin1').write(src)
            c=subprocess.run([COB,'run','prog.cob'],cwd=d,capture_output=True,timeout=60)
            e=c.stderr.decode('latin1')
            if c.returncode==2 and (m:=re.search(r'line (\d+): (.*)',e)):
                o=own[int(m[1])-1]
                if o is None or o in skip: print(e); sys.exit('ours: cannot place error')
                skip[o]=m[2]; continue
            return c.stdout.decode('latin1'),skip,e,c.returncode
    finally: shutil.rmtree(d)
def split(t):
    out={};cur=None
    for l in t.split('\n'):
        if m:=re.fullmatch(r'#(\d+)',l): cur=int(m[1]); out[cur]=[]
        elif cur is not None: out[cur].append(l)
    return out
def go(items,show=25,accept=True,**k):
    a,sa,ea,ra=native(items,**k); b,sb,eb,rb=ours(items,sa,**k)
    if ra or rb: print('status',ra,rb,ea[-300:],eb[-300:])
    A,B=split(a),split(b); bad=0
    for i,it in enumerate(items):
        if i in sa: continue
        if i in sb:
            bad+=1
            if bad<=show: print(f'WE REFUSE {it}: {sb[i]}')
        elif A.get(i)!=B.get(i) and not any('\0' in l for l in A.get(i) or []):
            bad+=1
            if bad<=show:
                print('DIFF',it[0].strip(),'|',it[1][:LIM].replace('\n',' ; '))
                x,y=A.get(i) or [],B.get(i) or []
                for j in range(max(len(x),len(y))):
                    p,q=(x+['<none>']*99)[j],(y+['<none>']*99)[j]
                    if p!=q: print(f'   {j}: want [{p}]\n      got  [{q}]')
    n=len(items)-len(sa); print(f'{n} compared, {bad} differ; {len(sa)} refused by GnuCOBOL')
    if accept and sa:
        # do we accept what it refuses?
        c=0
        ref=sorted(sa); 
        _,s2,_,_=ours(items,{i:1 for i in range(len(items)) if i not in sa},**k)
        yes=[i for i in ref if i not in s2]
        print(f'{len(yes)} of those we accept')
        for i in yes[:show]: print('  ',items[i][0].strip()[:100],'|',items[i][1][:80].replace('\n',' ; '),'|',sa[i])
