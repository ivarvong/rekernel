# SPDX-License-Identifier: MIT
from common import *
what=sys.argv[1]; random.seed(int(sys.argv[2])); n=int(sys.argv[3]); show=int(sys.argv[4])
r=random
def ntype(big=False):
    d=r.choice([1,2,3,4,5,7,9,12,18]); s=r.choice([0,0,0,1,2,2,3,4]); s=min(s,d)
    i=d-s
    p=('S' if r.random()<.7 else '')+(f'9({i})' if i else '')+(f'V9({s})' if s else '')
    k=r.random()
    if k<.45: u=r.choice(['','','','SIGN LEADING','SIGN TRAILING SEPARATE','SIGN LEADING SEPARATE']) if p[0]=='S' else ''
    elif k<.65: u='COMP-3'
    elif k<.85: u=r.choice(['COMP','BINARY','COMP-5'])
    elif k<.93: return r.choice(['BINARY-LONG','BINARY-SHORT','BINARY-CHAR UNSIGNED','BINARY-DOUBLE'])
    else: return r.choice(['COMP-1','COMP-2'])
    return f'PIC {p} {u}'
def ttype(): return r.choice(['PIC X(%d)'%r.randint(1,12),'PIC X(%d)'%r.randint(1,12),'PIC X(8) JUST RIGHT','PIC A(5)','PIC XXBXX/XX','PIC X(3)0X(3)'])
def etype(): return 'PIC '+r.choice(['ZZ9','ZZ,ZZ9.99','-(5)9.9','+9(4)','$$,$$9.99-','ZZZ','9(4).99','ZZ9.99CR','**9.9','Z(6)9.9(3)-'])
def lit():
    k=r.random()
    if k<.6: 
        v=str(r.choice([0,1,5,9,12,99,100,123,999,1234,10**5,123456789,r.randint(0,10**r.randint(1,17))]))
        if r.random()<.4: v+='.'+str(r.randint(0,9999)).zfill(r.choice([1,2,4]))[:4]
        return r.choice(['','','-'])+v
    return '"'+r.choice(['ABC','12','  7','12.5','-3','hello wo','007','1 2','','A1B2','99999','+4.25'])+'"'
items=[]
R=['ROUNDED','','','','ROUNDED MODE NEAREST-EVEN','ROUNDED MODE AWAY-FROM-ZERO','ROUNDED MODE TOWARD-LESSER','ROUNDED MODE TOWARD-GREATER','ROUNDED MODE TRUNCATION','ROUNDED MODE NEAREST-TOWARD-ZERO']
for i in range(n):
    nt=[ntype() for _ in range(4)]; tt=[ttype(),ttype()]; et=etype()
    T=nt+tt+[et]; N=[f'{"ABCDTUE"[k]}{i}' for k in range(7)]
    data='\n'.join(f'01 {a} {t}.' for a,t in zip(N,T)); A,B,C,D,X,Y,E=N
    P=[]
    if what=='mv':
        for _ in range(7):
            s=r.choice(N+[lit(),lit(),lit(),'ZERO','SPACES']); d=r.choice(N)
            if s==d: continue
            P.append(f'MOVE {s} TO {d}\nDISPLAY "{s.replace(chr(34),chr(39))} TO {d} [" {d} "]"')
        for a in N: P.insert(0,f'INITIALIZE {a}')
        P=['\n'.join(P)]
    elif what=='ar':
        for a in N[:4]: 
            P.append(f'MOVE {r.choice(["-",""])}{r.randint(0,10**r.randint(1,9))}.{r.randint(0,999)} TO {a}')
        for _ in range(5):
            op=r.choice(['ADD','ADDG','SUB','SUBG','MUL','MULG','DIV','DIVG','DIVR','COMP','COMP','COMP'])
            v=lambda: r.choice([A,B,C,str(r.randint(0,99)),f'{r.randint(0,99)}.{r.randint(0,99)}',f'-{r.randint(1,9)}'])
            ro=r.choice(R); t=r.choice([A,B,C,D]); t2=r.choice([D,E]); se='ON SIZE ERROR DISPLAY "SE"' if r.random()<.6 else ''
            if op=='ADD': s,e=f'ADD {v()} {v()} TO {t} {ro}','ADD'
            elif op=='ADDG': s,e=f'ADD {v()} {v()} GIVING {t2} {ro}','ADD'; t=t2
            elif op=='SUB': s,e=f'SUBTRACT {v()} FROM {t} {ro}','SUBTRACT'
            elif op=='SUBG': s,e=f'SUBTRACT {v()} FROM {v()} GIVING {t2} {ro}','SUBTRACT'; t=t2
            elif op=='MUL': s,e=f'MULTIPLY {v()} BY {t} {ro}','MULTIPLY'
            elif op=='MULG': s,e=f'MULTIPLY {v()} BY {v()} GIVING {t2} {ro}','MULTIPLY'; t=t2
            elif op=='DIV': s,e=f'DIVIDE {v()} INTO {t} {ro}','DIVIDE'
            elif op=='DIVG': s,e=f'DIVIDE {v()} INTO {v()} GIVING {t2} {ro}','DIVIDE'; t=t2
            elif op=='DIVR': s,e=f'DIVIDE {v()} BY {v()} GIVING {t2} {ro} REMAINDER {C}','DIVIDE'; t=t2
            else:
                x=v()
                for _ in range(r.randint(1,3)): 
                    o=r.choice('+-*/'); x=f'({x} {o} {v()})' if r.random()<.5 else f'{x} {o} {v()}'
                s,e=f'COMPUTE {t2} {ro} = {x}','COMPUTE'; t=t2
            P.append(f'{s} {se} END-{e}\nDISPLAY "{s} [" {t} "] " {C}')
    elif what=='cmp':
        for a in N: P.append(f'MOVE {r.choice(["5","-5","12","0","12.5","ZERO"]) if a!=X and a!=Y else r.choice(["SPACES",chr(34)+"5"+chr(34),chr(34)+"012"+chr(34),chr(34)+"ABC"+chr(34),"ZERO"])} TO {a}')
        for _ in range(8):
            s=r.choice(N+[lit()]); d=r.choice(N+[lit(),'ZERO','SPACES','HIGH-VALUES'])
            o=r.choice(['=','>','<','>=','NOT ='])
            P.append(f'IF {s} {o} {d} DISPLAY "{s.replace(chr(34),chr(39))} {o} {d.replace(chr(34),chr(39))} Y" ELSE DISPLAY "N" END-IF')
        for a in N: P.append(f'IF {a} IS NUMERIC DISPLAY "NUM" ELSE DISPLAY "NOT" END-IF')
    items.append((data,'\n'.join(P)))
go(items,show=show)
