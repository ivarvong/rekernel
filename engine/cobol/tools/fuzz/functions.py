# SPDX-License-Identifier: MIT
from common import *
random.seed(int(sys.argv[1])); n=int(sys.argv[2]); show=int(sys.argv[3]); r=random
def q(s): return '"'+s+'"'
def num():
    k=r.random()
    if k<.3: return str(r.randint(-20,200))
    if k<.6: return f'{r.randint(-50,50)}.{r.randint(0,999)}'
    if k<.7: return r.choice(['0','0.5','-0.5','1','100000','0.001'])
    return r.choice(['NA','NB','NC','ND'])
def pos(): return r.choice([str(r.randint(1,60)),f'{r.randint(0,20)}.{r.randint(1,99)}','NB'])
def txt(): return r.choice([q(''.join(r.choice('abC dEf 12') for _ in range(r.randint(1,9)))),'XA','XB','XC'])
def date(): return str(r.choice([20240229,19991231,20000101,20261231,r.randint(1650,2100)*10000+r.randint(1,12)*100+r.randint(1,28)]))
def f():
    F=r.choice
    c=F(['ABS','ACOS','ANNUITY','ASIN','ATAN','BYTE-LENGTH','CHAR','CONCATENATE','COS','DATE-OF-INTEGER','DATE-TO-YYYYMMDD','DAY-OF-INTEGER','DAY-TO-YYYYDDD','E','EXP','EXP10','FACTORIAL','FRACTION-PART','INTEGER','INTEGER-OF-DATE','INTEGER-OF-DAY','INTEGER-PART','LENGTH','LOG','LOG10','LOWER-CASE','MAX','MEAN','MEDIAN','MIDRANGE','MIN','MOD','NUMVAL','NUMVAL-C','NUMVAL-F','ORD','ORD-MAX','ORD-MIN','PI','PRESENT-VALUE','RANGE','REM','REVERSE','SIGN','SIN','SQRT','STANDARD-DEVIATION','STORED-CHAR-LENGTH','SUBSTITUTE','SUM','TAN','TEST-DATE-YYYYMMDD','TEST-DAY-YYYYDDD','TEST-NUMVAL','TRIM','UPPER-CASE','VARIANCE','YEAR-TO-YYYY','MAXT','MINT','HIGHEST-ALGEBRAIC','LOWEST-ALGEBRAIC','TEST-NUMVAL-C'])
    many=lambda g,a=1,b=5:' '.join(g() for _ in range(r.randint(a,b)))
    nv=lambda: q(F([' 12.5 ','-3','  +4.25','4 -','12.5CR','12.5 DB','1,234.5','$12','','abc','1 2','.5','5.','- 7','1.2E3','1E-2','--1']))
    if c in('ABS','ATAN','COS','SIN','TAN','INTEGER','INTEGER-PART','FRACTION-PART','SIGN'): return f'{c}({num()})'
    if c in('ACOS','ASIN'): return f'{c}({F(["0.5","-0.25","1","0","-1","0.999"])})'
    if c=='EXP': return f'EXP({F(["1","2.5","-1","0","10","0.1"])})'
    if c=='EXP10': return f'EXP10({F(["1","2","-1","0","3","0.5"])})'
    if c=='ANNUITY': return f'ANNUITY({F(["0.05","0","0.0075","1"])} {r.randint(1,36)})'
    if c=='CHAR': return f'CHAR({r.randint(34,120)})'
    if c=='CONCATENATE': return f'{c}({many(txt)})'
    if c=='DATE-OF-INTEGER' or c=='DAY-OF-INTEGER': return f'{c}({r.randint(1,160000)})'
    if c=='DATE-TO-YYYYMMDD': return f'{c}({r.randint(0,99)*10000+1225} {F(["","50","20"])})'
    if c=='DAY-TO-YYYYDDD': return f'{c}({r.randint(0,99)*1000+45} {F(["","50"])})'
    if c=='YEAR-TO-YYYY': return f'{c}({r.randint(0,99)} {F(["","50","10"])})'
    if c in('E','PI'): return c
    if c=='FACTORIAL': return f'{c}({r.randint(0,20)})'
    if c=='INTEGER-OF-DATE': return f'{c}({date()})'
    if c=='INTEGER-OF-DAY': return f'{c}({r.randint(1700,2100)*1000+r.randint(1,365)})'
    if c=='TEST-DATE-YYYYMMDD': return f'{c}({F([date(),"20230229","20231301","15000101","20230100"])})'
    if c=='TEST-DAY-YYYYDDD': return f'{c}({F(["2023365","2023366","2024366","1500001","2023000"])})'
    if c in('LENGTH','BYTE-LENGTH','LOWER-CASE','UPPER-CASE','REVERSE','STORED-CHAR-LENGTH'): return f'{c}({F(["XA","XB","XC"]) if c=="STORED-CHAR-LENGTH" else txt()})'
    if c in('LOG','LOG10','SQRT'): return f'{c}({pos()})'
    if c in('MAX','MIN','MEAN','MEDIAN','MIDRANGE','RANGE','SUM','STANDARD-DEVIATION','VARIANCE','ORD-MAX','ORD-MIN'): return f'{c}({many(num)})'
    if c in('MAXT','MINT'): return f'{c[:3]}({many(txt)})'
    if c=='MOD': return f'{c}({r.randint(-50,50)} {F(["3","7","-4","11"])})'
    if c=='REM': return f'{c}({num()} {F(["3","7","-4","2.5"])})'
    if c in('NUMVAL','NUMVAL-C','TEST-NUMVAL','TEST-NUMVAL-C'): return f'{c}({nv()})'
    if c=='NUMVAL-F': return f'{c}({nv()})'
    if c=='ORD': return f'ORD({q(F("aZ0 "))})'
    if c=='PRESENT-VALUE': return f'{c}({F(["0.05","0.1","0"])} {many(lambda:str(r.randint(1,500)),1,4)})'
    if c=='SUBSTITUTE': return f'{c}({txt()} {q(F(["a","C ","12"]))} {q(F(["X","yy"," "]))})'
    if c=='TRIM': return f'{c}({txt()} {F(["","LEADING","TRAILING"])})'
    return f'{c}({F(["NA","NB","NC"])})'
items=[]
for i in range(n):
    s=f(); P=f'DISPLAY {q(s.replace(chr(34),chr(39)))} "=[" FUNCTION {s} "]"'
    if r.random()<.5 and s.split('(')[0] not in ('MAX','MIN','CHAR','CONCATENATE','LOWER-CASE','UPPER-CASE','REVERSE','TRIM','SUBSTITUTE'): P+=f'\nCOMPUTE R{i} ROUNDED = FUNCTION {s} * {r.choice(["1","2.5","3"])} + {r.choice(["0","1","0.125"])} DISPLAY R{i}'
    items.append((f'01 R{i} PIC S9(9)V9(6).',P))
go(items,show=show,common='01 NA PIC S9(4)V99 VALUE -12.34.\n01 NB PIC 9(3) VALUE 42.\n01 NC PIC S9(5)V9(3) COMP-3 VALUE 1.125.\n01 ND PIC S9(4) COMP VALUE -7.\n01 XA PIC X(6) VALUE "abc".\n01 XB PIC X(8) VALUE "  Hi x".\n01 XC PIC X(4).\n')
