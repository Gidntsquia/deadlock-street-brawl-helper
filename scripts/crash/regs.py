import struct,sys
d=open(sys.argv[1],'rb').read()
sig,ver,n,rva=struct.unpack_from('<IIII',d,0)
for i in range(n):
    t,sz,r=struct.unpack_from('<III',d,rva+i*12)
    if t==6:
        tid,=struct.unpack_from('<I',d,r)
        code,flags,rec,addr,npar=struct.unpack_from('<IIQQI',d,r+8)
        pars=struct.unpack_from('<4Q',d,r+8+32)
        csz,crva=struct.unpack_from('<II',d,r+160)
        print('code %x addr %x params'%(code,addr),[hex(x) for x in pars[:npar]])
        names='rax rcx rdx rbx rsp rbp rsi rdi r8 r9 r10 r11 r12 r13 r14 r15 rip'.split()
        vals=struct.unpack_from('<17Q',d,crva+0x78)
        for a,b in zip(names,vals): print(a,hex(b))
