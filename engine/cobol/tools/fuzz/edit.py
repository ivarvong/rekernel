# SPDX-License-Identifier: MIT
from common import *
random.seed(int(sys.argv[1])); n=int(sys.argv[2])
def pic():
    r=random.random
    def rep(c,k): return c*k if r()<.5 else f'{c}({k})'
    ins=lambda: random.choice(['']*6+[',',',','B','/','0'])
    k=random.choice('ZZ*9+-$F')
    s=''
    lead=random.choice(['']*5+['+','-','$','+$','-$'])
    body=''
    if k=='F': k=random.choice('Z*')
    if k in '+-$':
        body=k+ins()+''.join(k+ins() for _ in range(random.randint(1,4)))
        if lead.endswith(k) or (k in '+-' and lead[:1] in '+-'): lead=''
    elif k!='9': body=''.join(k+ins() for _ in range(random.randint(1,4)))
    nine=''.join('9'+ins() for _ in range(random.choice([0,1,1,2,3])))
    s=lead+body+nine
    d=random.choice(['','','.','V'])
    if d:
        if nine or k=='9' or r()<.5: s+=d+'9'*random.randint(1,3)
        else: s+=d+k*random.randint(1,3)
    if not any(c in lead+body for c in '+-') : s+=random.choice(['']*4+['+','-','CR','DB'])
    if s.count('$')>1 and (s[-1] in '+-' or '$' in s.partition('.')[2]+s.partition('V')[2]): return pic()
    return s.rstrip(',').replace('DB','CR') 
vals=['0','1','-1','12','-12','123.45','-123.45','1234.567','-0.05','0.004','-0.001','98765.4321','-98765.4','100','-100.5','2000000.02']
items=[]
for i in range(n):
    p=pic(); z=' BLANK WHEN ZERO' if random.random()<.15 and '*' not in p else ''
    v=random.sample(vals,7)
    items.append((f'01 E{i} PIC {p}{z}.','\n'.join(f'MOVE {x} TO E{i} DISPLAY "{x} [" E{i} "]"' for x in v)+f'\nCOMPUTE E{i} = V1 * 3 DISPLAY "[" E{i} "]" COMPUTE E{i} ROUNDED = V2 / 7 DISPLAY "[" E{i} "]" MOVE E{i} TO V3 DISPLAY V3'))
go(items,accept=False,show=int(sys.argv[3]) if len(sys.argv)>3 else 15,common='01 V1 PIC S9(5)V99 VALUE -12.34.\n01 V2 PIC S9(5)V99 VALUE -31.\n01 V3 PIC S9(6)V9(4).\n')
