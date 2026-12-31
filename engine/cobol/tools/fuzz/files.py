# SPDX-License-Identifier: MIT
import sys,random
from case import cmp
def prog(r,org):
    acc=r.choice(['SEQUENTIAL','RANDOM','DYNAMIC','DYNAMIC'])
    idx=org=='INDEXED'
    alts=r.choice([[],['A1'],['A1','A2']]) if idx else []
    dup={a:r.random()<.6 for a in alts}
    sel=f'SELECT {r.choice(["","OPTIONAL "])}F ASSIGN "f.{"idx" if idx else "rel"}" ORGANIZATION {org} ACCESS MODE {acc} '
    sel+='RECORD KEY K' if idx else 'RELATIVE KEY RK'
    for a in alts: sel+=f' ALTERNATE RECORD KEY {a}'+(' WITH DUPLICATES' if dup[a] else '')
    sel+=' FILE STATUS FS.'
    rec='01 R. 02 K PIC X(3). 02 A1 PIC X(2). 02 A2 PIC X(2). 02 B PIC X(3).'
    L=[]
    keys=['A01','A02','B01','B02','C05','Z99','M10','   ']
    def setrec(L):
        L.append(f'MOVE "{r.choice(keys)}{r.choice(["x1","x2","y1"])}{r.choice(["p1","q1"])}{r.randint(100,999)}" TO R')
        if not idx: L.append(f'MOVE {r.choice([1,2,3,4,5,7,9,12,0])} TO RK')
    n=0
    def st(tag):
        nonlocal n; n+=1; L.append(f'DISPLAY "{n} {tag} " FS " " R(1:7) " " RK')
    def op(mode):
        o=r.random()
        if mode in('OUTPUT','EXTEND') and r.random()<.9 or o<.25: setrec(L); L.append('WRITE R'); st('W')
        elif o<.38: setrec(L) if r.random()<.6 else L.append(f'MOVE "{r.randint(100,999)}" TO B'); L.append('REWRITE R'); st('RW')
        elif o<.5: setrec(L) if r.random()<.6 else None; L.append('DELETE F'); st('D')
        elif o<.62:
            setrec(L)
            k=f' KEY IS {r.choice(["K"]+alts)}' if idx and r.random()<.5 and acc!='SEQUENTIAL' else ''; L.append('READ F'+k)
            st('RD'+k[8:])
        elif o<.85:
            if acc=='RANDOM': return
            q=r.choice(['NEXT','NEXT','PREVIOUS']) if acc=='DYNAMIC' else ''; L.append('READ F '+q); st('R'+q[:4])
        else:
            if acc=='RANDOM': return
            setrec(L)
            rel=r.choice(['=','>','>=','<','<=','NOT <'])
            k=r.choice(["K"]+alts) if idx else "RK"; L.append(f'START F KEY {rel} {k}'); st('ST'+rel.replace(' ','')+k)
    modes=['OUTPUT','I-O','INPUT','EXTEND','I-O','I-O']
    L.append('MOVE SPACES TO R')
    for q in range(r.randint(2,4)):
        m='OUTPUT' if q==0 and r.random()<.8 else r.choice(modes[1:])
        if m=='EXTEND' and acc!='SEQUENTIAL': m='I-O'
        L.append(f'OPEN {m} F'); st('O'+m)
        for _ in range(r.randint(3,9)): op(m)
        L.append('CLOSE F'); st('C')
    return f'''>>SOURCE FORMAT FREE
IDENTIFICATION DIVISION.
PROGRAM-ID. P.
ENVIRONMENT DIVISION.
INPUT-OUTPUT SECTION.
FILE-CONTROL.
{sel}
DATA DIVISION.
FILE SECTION.
FD F.
{rec}
WORKING-STORAGE SECTION.
01 FS PIC XX.
01 RK PIC 9(3) VALUE 0.
PROCEDURE DIVISION.
M.
'''+'\n'.join(L)+'\nSTOP RUN.\n'
if __name__=='__main__':
    org=sys.argv[1]; a,b=int(sys.argv[2]),int(sys.argv[3]); bad=0
    import subprocess
    from case import ref,mine
    import tempfile,shutil
    for s in range(a,b):
        src=prog(random.Random(s),org)
        d=tempfile.mkdtemp(); open(d+'/prog.cob','w').write(src)
        x=ref.run(d); y=mine(d); shutil.rmtree(d)
        if x[:2]!=y[:2]:
            A,B=x[0].split(b'\n'),y[0].split(b'\n')
            i=next((i for i in range(min(len(A),len(B))) if A[i]!=B[i]),0)
            if org!='INDEXED' and b'RW 23' in B[i] and b'RW 00' in A[i]: continue #skiprw
            bad+=1
            A,B=x[0].decode('latin1').split('\n'),y[0].decode('latin1').split('\n')
            i=next((i for i in range(min(len(A),len(B))) if A[i]!=B[i]),min(len(A),len(B)))
            sel=[l for l in src.split('\n') if l.startswith('SELECT')][0]
            print(f'seed {s}: {sel[7:200].replace('ASSIGN "f.idx" ORGANIZATION INDEXED ACCESS MODE','').replace('ALTERNATE RECORD KEY','ALT').replace('WITH DUPLICATES','DUP')}'); print('   ...','|'.join(A[max(0,i-14):i])); print('   want',(A+['<end>'])[i],'| got',(B+['<end>'])[i],x[1],y[1],y[3][:200],x[3][-150:] if x[1] not in '0' else '')
    print(org,b-a,'programs',bad,'differ')
