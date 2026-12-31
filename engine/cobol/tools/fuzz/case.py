# SPDX-License-Identifier: MIT
# run a case folder both ways, compare
import sys,subprocess,os,shutil,tempfile
HERE=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); sys.path.insert(0,HERE+'/tools'); av=sys.argv; sys.argv=['ref','show']
import io,contextlib
try:
    with contextlib.redirect_stdout(io.StringIO()): import ref
except SystemExit: ref=sys.modules.get('ref')
if ref is None:
    src=open(HERE+'/tools/ref.py').read().rsplit('\nmain()',1)[0]
    class M: pass
    g={'__name__':'ref'}; exec(src,g); ref=M(); ref.run=g['run']
COB=HERE+'/target/release/cob'
def mine(case):
    d=tempfile.mkdtemp()
    for f in os.listdir(case):
        if os.path.isfile(case+'/'+f): shutil.copy(case+'/'+f,d)
    had={f:open(d+'/'+f,'rb').read() for f in os.listdir(d)}
    try: r=subprocess.run([COB,'run','prog.cob'],cwd=d,capture_output=True,timeout=5,stdin=open(case+'/stdin') if os.path.exists(case+'/stdin') else subprocess.DEVNULL)
    except subprocess.TimeoutExpired: shutil.rmtree(d); return b'HANGS','x',{},''
    fs={f:open(d+'/'+f,'rb').read() for f in sorted(os.listdir(d))}
    fs={f:b for f,b in fs.items() if had.get(f)!=b and not f.endswith(('.idx','.rel','.srt'))}
    shutil.rmtree(d); return r.stdout,str(r.returncode),fs,r.stderr.decode('latin1')
def cmp(src,name='',stdin=None,quiet=False):
    d=tempfile.mkdtemp(); open(d+'/prog.cob','w',encoding='latin1').write(src)
    if stdin is not None: open(d+'/stdin','w').write(stdin)
    a=ref.run(d); b=mine(d); shutil.rmtree(d)
    ok=a[:3]==b[:3] or a[1]=='refused' and b[1]=='2'
    if not ok:
        print('DIFF',name)
        print('  want',a[0],a[1],a[2],a[3][-400:]); print('  got ',b[0],b[1],b[2],b[3][:300])
    elif not quiet: print('same',name,a[1],a[2] if a[2] else a[0][:200])
    return ok
sys.argv=av
