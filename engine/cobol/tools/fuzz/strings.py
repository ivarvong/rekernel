# SPDX-License-Identifier: MIT
from common import *
what=sys.argv[1]; random.seed(int(sys.argv[2])); n=int(sys.argv[3]); show=int(sys.argv[4]); r=random
def q(s): return '"'+s+'"'
W=['A','B','AB','  ','ABAB','AAB','x','-','1','12','C']
def txt(k): return ''.join(r.choice('AABB  C-1,;x') for _ in range(k))
items=[]
for i in range(n):
    sz=r.randint(4,16)
    data=f'01 S{i} PIC X({sz}). 01 T{i} PIC X(12). 01 U{i} PIC X(3). 01 V{i} PIC 9(4). 01 N{i} PIC S9(3)V9. 01 C{i} PIC 99. 01 P{i} PIC 99. 01 K{i} PIC 9 COMP. 01 L{i} PIC X(2). 01 D{i} PIC X(2).'
    S,T,U,V,N,C,P,K,L,D=[f'{c}{i}' for c in 'STUVNCPKLD']
    A=[f'MOVE {q(txt(sz))} TO {S} MOVE ALL "." TO {T} MOVE "AB1" TO {U} MOVE 12 TO {V} MOVE -7.5 TO {N} MOVE 0 TO {C} MOVE {r.randint(1,4)} TO {P} MOVE 3 TO {K} MOVE "AB" TO {L} MOVE "zz" TO {D}','DISPLAY "S=[" '+S+' "]"']
    src=lambda: r.choice([S,S,T,U,V,N,L,q(r.choice(W)),f'{S}(2:3)',f'{S}({K}:)' if sz>4 else S])
    dl=lambda: r.choice([q(r.choice(W)),'SPACE',L,'","','ALL "A"' if what=='un' else '"A"','ZERO'])
    lim=lambda: r.choice(['','','',f' BEFORE INITIAL {q(r.choice(W))}',f' AFTER {q(r.choice(W))}',f' BEFORE {q(r.choice(W))} AFTER {q(r.choice(W))}'])
    for _ in range(3):
        if what=='st':
            g=' '.join(f'{src()} {src() if r.random()<.3 else ""} DELIMITED BY {r.choice(["SIZE",dl(),dl()])}' for _ in range(r.randint(1,3)))
            s=f'STRING {g} INTO {T} {"WITH POINTER "+P if r.random()<.5 else ""} {"ON OVERFLOW DISPLAY "+q("OV")+" NOT ON OVERFLOW DISPLAY "+q("OK") if r.random()<.5 else ""} END-STRING DISPLAY "[" {T} "] " {P}'
        elif what=='un':
            tg=' '.join(f'{r.choice([T,U,V,N,U,L])}{" DELIMITER IN "+D if d and r.random()<.3 else ""}{" COUNT IN "+C if d and r.random()<.3 else ""}' for d in [1] for _ in range(r.randint(1,4)))
            de=r.random()<.8
            if not de: tg=' '.join(r.choice([T,U,V,L]) for _ in range(r.randint(1,3)))
            s=f'UNSTRING {S} {"DELIMITED BY "+" OR ".join(dl() for _ in range(r.randint(1,2))) if de else ""} INTO {tg} {"WITH POINTER "+P if r.random()<.3 else ""} {"TALLYING IN "+K if r.random()<.4 else ""} {"ON OVERFLOW DISPLAY "+q("OV")+" NOT ON OVERFLOW DISPLAY "+q("OK") if r.random()<.5 else ""} END-UNSTRING DISPLAY "[" {T} "][" {U} "][" {V} "][" {N} "][" {L} "] " {D} " " {C} " " {P} " " {K}'
        else:
            k=r.random()
            if k<.4:
                g=' '.join(r.choice([f'ALL {q(r.choice(W))}',f'LEADING {q(r.choice(W))}',f'TRAILING {q(r.choice(W))}','CHARACTERS',f'ALL {L}'])+lim() for _ in range(r.randint(1,3)))
                s=f'MOVE 0 TO {C} INSPECT {S} TALLYING {C} FOR {g} DISPLAY {C}'
            elif k<.8:
                def rep():
                    w=r.choice(W); 
                    return r.choice([f'ALL {q(w)} BY {q(("zyxw")[:len(w)])}',f'LEADING {q(w)} BY {q(("*#*#")[:len(w)])}',f'FIRST {q(w)} BY {q(("1234")[:len(w)])}',f'TRAILING {q(w)} BY {q(("____")[:len(w)])}','CHARACTERS BY "+"','ALL SPACES BY ZEROS'])+lim()
                s=f'INSPECT {S} REPLACING {" ".join(rep() for _ in range(r.randint(1,2)))} DISPLAY "[" {S} "]"'
            elif k<.9: s=f'INSPECT {S} CONVERTING "AB1" TO "ab!"{lim()} DISPLAY "[" {S} "]"'
            else: s=f'INSPECT {r.choice([V,N])} REPLACING ALL "1" BY "2" FIRST "5" BY "6" DISPLAY {V} " " {N}'
        A.append(s)
    items.append((data,'\n'.join(A)))
go(items,show=show)
