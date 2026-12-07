import sys,struct,re,pickle; sys.path.insert(0,__import__('os').path.dirname(__file__))
from pe import PE
p=PE('bin/'+sys.argv[1]); d=p.d
text=[s for s in p.secs if s[0]=='.text'][0]; tva,trp,trs=text[1],text[3],text[4]
def rva_of(off):
    for nm,va,vs,rp,rs in p.secs:
        if rp<=off<rp+rs: return va+off-rp
targets={}
for a in sys.argv[2:]:
    if re.fullmatch(r'0x[0-9a-f]+',a): targets[int(a,16)]=a
    else:
        for m in re.finditer(b'\0'+a.encode()+b'\0',d): targets[rva_of(m.start()+1)]=a
res={t:[] for t in targets}
for k in range(4):
    n=(trs-k)//4
    ip=tva+k+4
    for (v,) in struct.iter_unpack('<i',d[trp+k:trp+k+n*4]):
        t=ip+v
        if t in res: res[t].append(ip-4)
        ip+=4
for t,nm in targets.items(): print(nm,hex(t),[hex(x) for x in res[t]])
