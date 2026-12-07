import struct,sys; sys.path.insert(0,__import__('os').path.dirname(__file__))
from pe import PE
d=open(sys.argv[1],'rb').read()
sig,ver,n,rva=struct.unpack_from('<IIII',d,0)
mods=[];ranges=[]
for i in range(n):
    t,sz,r=struct.unpack_from('<III',d,rva+i*12)
    if t==4:
        c,=struct.unpack_from('<I',d,r)
        for j in range(c):
            o=r+4+j*108
            base,size=struct.unpack_from('<QI',d,o); nr,=struct.unpack_from('<I',d,o+20); ln,=struct.unpack_from('<I',d,nr)
            mods.append((base,size,d[nr+4:nr+4+ln].decode('utf-16le').split('\\')[-1]))
    if t==6: csz,crva=struct.unpack_from('<II',d,r+160)
    if t==5:
        c,=struct.unpack_from('<I',d,r)
        for j in range(c):
            a,z,rv=struct.unpack_from('<QII',d,r+4+j*16); ranges.append((a,z,rv))
pes={'client.dll':PE('bin/client.dll'),'panorama.dll':PE('bin/panorama.dll')}
def mem(a,nb):
    for s,z,off in ranges:
        if s<=a<s+z: return d[off+a-s:off+min(z,a-s+nb)]
rsp,=struct.unpack_from('<Q',d,crva+0x98)
st=mem(rsp,int(sys.argv[2],0)); seen=set()
for k in range(0,len(st)-7,8):
    v,=struct.unpack_from('<Q',st,k)
    m=mem(v,64)
    if not m or len(m)<8: continue
    vt,=struct.unpack_from('<Q',m,0)
    for b,s,nm in mods:
        if b<=vt<b+s and nm in pes:
            r=pes[nm].rtti(vt-b)
            if not r.startswith('no rtti'):
                print('%04x obj %x vt %s+0x%x %s | %s'%(k,v,nm,vt-b,r,m[8:40].hex()))
