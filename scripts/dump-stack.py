import struct,sys
def run(p):
    d=open(p,'rb').read()
    sig,ver,n,rva=struct.unpack_from('<IIII',d,0)
    mods=[];ranges=[];threads={}
    for i in range(n):
        t,sz,r=struct.unpack_from('<III',d,rva+i*12)
        if t==4:
            c,=struct.unpack_from('<I',d,r)
            for j in range(c):
                o=r+4+j*108
                base,size=struct.unpack_from('<QI',d,o); nr,=struct.unpack_from('<I',d,o+20); ln,=struct.unpack_from('<I',d,nr)
                mods.append((base,size,d[nr+4:nr+4+ln].decode('utf-16le').split('\\')[-1]))
        if t==6:
            tid,=struct.unpack_from('<I',d,r); csz,crva=struct.unpack_from('<II',d,r+160)
        if t==3:
            c,=struct.unpack_from('<I',d,r)
            for j in range(c):
                o=r+4+j*48
                threads[struct.unpack_from('<I',d,o)[0]]=struct.unpack_from('<QII',d,o+24)
        if t==9:
            c,b=struct.unpack_from('<QQ',d,r)
            for j in range(c):
                s,z=struct.unpack_from('<QQ',d,r+16+j*16); ranges.append((s,z,b)); b+=z
        if t==5:
            c,=struct.unpack_from('<I',d,r)
            for j in range(c):
                s,z,rv=struct.unpack_from('<QII',d,r+4+j*16); ranges.append((s,z,rv))
    def w(a):
        for b,s,nm in mods:
            if b<=a<b+s: return '%s+0x%x'%(nm,a-b)
    rsp,=struct.unpack_from('<Q',d,crva+0x98)
    print(p.split('/')[-1],'tid',tid,'main' if tid==list(threads)[0] else 'not-main','rsp',hex(rsp))
    for s,z,off in ranges:
        if s<=rsp<s+z:
            out=[]
            for k in range(rsp-s,min(z,rsp-s+0x8000),8):
                m=w(struct.unpack_from('<Q',d,off+k)[0])
                if m and not m.endswith('+0x0'): out.append(m)
            print(' '+' | '.join(out[:70])); return
    print(' stack memory not in dump; ranges',len(ranges))
for p in sys.argv[1:]: run(p)
