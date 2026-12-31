# SPDX-License-Identifier: MIT
import sys,random,tempfile,shutil
from case import ref,mine
def line(n,cols): return f'05 LINE {n}. '+' '.join(cols)
def prog(r):
    lim=r.choice([10,12,15,20]); foot=lim-r.randint(0,3); last=foot-r.randint(0,3); first=r.randint(2,4)
    ctl=r.choice(['','K','K','FINAL K','K J'])
    G=[]
    def lit(t): return f'10 COLUMN {r.choice([1,1,3])} PIC X({len(t)}) VALUE "{t}".'
    if r.random()<.3 and first>3: G.append('01 TYPE RH. '+line(r.choice([1,2]),[lit('REPORT HEAD')])+('' if 1 else ''))
    if 0: G[-1]=G[-1].replace('TYPE RH.','TYPE RH NEXT GROUP NEXT PAGE.')
    if r.random()<.6: G.append('01 TYPE PH. '+line(3 if G and first>3 else (r.choice([1,1,2]) if first>2 else 1),[lit('PAGE'),'10 COLUMN 8 PIC Z9 SOURCE PAGE-COUNTER.']))
    ks=[c for c in ctl.split() if c!='FINAL']
    for c in ctl.split():
        if r.random()<.4: G.append(f'01 TYPE CH {c}. '+line('PLUS '+str(r.choice([1,2])),[lit('CH '+c)]))
    dl='PLUS '+str(r.choice([1,1,1,2]))
    G.append('01 D TYPE DE. '+line(dl,['10 COLUMN 1 PIC X SOURCE K.','10 COLUMN 3 PIC 9 SOURCE J.'+'','10 COLUMN 6 PIC ZZ9 SOURCE N.','10 COLUMN 12 PIC 99 SOURCE LINE-COUNTER.'])+(' '+line('PLUS 1',[lit('second')]) if r.random()<.15 else ''))
    if ks and r.random()<.3: G[-1]=G[-1].replace('10 COLUMN 1 PIC X SOURCE K.','10 COLUMN 1 PIC X SOURCE K GROUP INDICATE.')
    for c in reversed(ctl.split()):
        if r.random()<.6: G.append(f'01 TYPE CF {c}'+r.choice(['','','',' NEXT GROUP PLUS 1',' NEXT GROUP NEXT PAGE'] if c!='FINAL' else [''])+'. '+line('PLUS '+str(r.choice([1,1,2])),[lit('SUM '+c),'10 COLUMN 14 PIC ZZZ9 SUM N.']))
    if r.random()<.5: G.append('01 TYPE PF. '+line(r.choice([str(foot+1) if foot<lim else str(lim),str(lim),'PLUS 1' if foot<lim else str(lim)]),[lit('PF'),'10 COLUMN 8 PIC Z9 SOURCE PAGE-COUNTER.']))
    if r.random()<.35: G.append('01 TYPE RF. '+line(r.choice(['PLUS 1','PLUS 1','PLUS 2',str(first)]),[lit('REPORT FOOT')]))
    n=r.randint(1,26); kk=r.randint(3,9); jj=r.randint(2,5)
    page=f'PAGE LIMIT {lim} HEADING 1 FIRST DETAIL {first} LAST DETAIL {last} FOOTING {foot}' if r.random()<.9 else ''
    if not page: G=[g for g in G if 'TYPE PH' not in g and 'TYPE PF' not in g and 'NEXT PAGE' not in g]
    return f'''>>SOURCE FORMAT FREE
IDENTIFICATION DIVISION.
PROGRAM-ID. P.
ENVIRONMENT DIVISION.
INPUT-OUTPUT SECTION.
FILE-CONTROL.
SELECT F ASSIGN "o.txt" ORGANIZATION LINE SEQUENTIAL.
DATA DIVISION.
FILE SECTION.
FD F REPORT R.
WORKING-STORAGE SECTION.
01 K PIC X. 01 J PIC 9. 01 N PIC 999. 01 Q PIC 99.
REPORT SECTION.
RD R {"CONTROL "+ctl if ctl else ""} {page}.
'''+'\n'.join(G)+f'''
PROCEDURE DIVISION.
M.
OPEN OUTPUT F INITIATE R
PERFORM VARYING N FROM 1 BY 1 UNTIL N > {n}
COMPUTE Q = 1 + N / {kk} MOVE FUNCTION CHAR(65 + Q) TO K COMPUTE J = FUNCTION MOD(N / {jj}, 10)
GENERATE D
END-PERFORM
TERMINATE R CLOSE F STOP RUN.
'''
if __name__=='__main__':
    a,b,show=map(int,sys.argv[1:4]); bad=0; refd=0
    from concurrent.futures import ThreadPoolExecutor
    def one(s):
        src=prog(random.Random(s)); d=tempfile.mkdtemp(); open(d+'/prog.cob','w').write(src)
        x=ref.run(d); y=mine(d); shutil.rmtree(d); return s,src,x,y
    for s,src,x,y in ThreadPoolExecutor(6).map(one,range(a,b)):
        if x[1]=='refused': refd+=1; print(s,'refused',x[3][-200:]) if refd<3 else None; continue
        if x[:3]!=y[:3]:
            bad+=1
            if bad>show: continue
            A,B=[z[2].get('o.txt',b'').decode('latin1').split('\n') for z in (x,y)]
            print(f'--- seed {s}',x[1],y[1],y[3][:300]); print('\n'.join(src.split('REPORT SECTION.\n')[1].split('PROCEDURE')[0].split('\n')))
            i=next((i for i in range(min(len(A),len(B))) if A[i]!=B[i]),min(len(A),len(B)))
            print(f'first at {i+1} of {len(A)},{len(B)}'); 
            for j in range(max(0,i-14),min(i+6,max(len(A),len(B)))): print(f'{j+1:3} {(A+["<>"]*99)[j]:26}| {(B+["<>"]*99)[j]}')
    print(b-a,'reports',bad,'differ',refd,'refused')
