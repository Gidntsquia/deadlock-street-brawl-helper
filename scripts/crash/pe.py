import struct
class PE:
    def __init__(s,p):
        s.d=open(p,'rb').read(); d=s.d
        pe=struct.unpack_from('<I',d,0x3c)[0]
        ns=struct.unpack_from('<H',d,pe+6)[0]; osz=struct.unpack_from('<H',d,pe+20)[0]
        s.base=struct.unpack_from('<Q',d,pe+24+24)[0]
        s.secs=[]
        o=pe+24+osz
        for i in range(ns):
            nm=d[o:o+8].rstrip(b'\0').decode(); vs,va,rs,rp=struct.unpack_from('<IIII',d,o+8); s.secs.append((nm,va,max(vs,rs),rp,rs)); o+=40
    def off(s,rva):
        for nm,va,vs,rp,rs in s.secs:
            if va<=rva<va+vs and rva-va<rs: return rp+rva-va
    def q(s,rva): return struct.unpack_from('<Q',s.d,s.off(rva))[0]
    def i(s,rva): return struct.unpack_from('<I',s.d,s.off(rva))[0]
    def cstr(s,rva,n=200):
        o=s.off(rva); return s.d[o:s.d.index(b'\0',o)][:n].decode('latin1')
    def rtti(s,vt):
        try:
            col=s.q(vt-8)-s.base; td=s.i(col+12); return s.cstr(td+16)
        except Exception as e: return 'no rtti (%s)'%e
