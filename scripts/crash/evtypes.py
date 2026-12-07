import sys,re,subprocess,struct; sys.path.insert(0,__import__('os').path.dirname(__file__))
from pe import PE
p=PE('bin/client.dll'); d=p.d
sites={'CitadelShopModIconClickedInPurchasePanel':0x1ccfb8,'CitadelHeroSelected':0x1c2288,'CitadelItemDraftEnterState':0x1d2e78,'CitadelPurchaseModItem':0x1e13b8}
def dis(a,n):
    return subprocess.run(['objdump','-d','-M','intel','--start-address=%#x'%(0x180000000+a),'--stop-address=%#x'%(0x180000000+a+n),'bin/client.dll'],capture_output=True,text=True).stdout
glob={}
for nm,a in sites.items():
    m=re.search(r'lea\s+rcx,\[rip\+0x[0-9a-f]+\]\s+# 0x18([0-9a-f]+)',dis(a-0x20,0x70)); glob[int(m.group(1),16)]=nm
text=[s for s in p.secs if s[0]=='.text'][0]; tva,trp,trs=text[1],text[3],text[4]
res={g:[] for g in glob}
for k in range(4):
    n=(trs-k)//4; ip=tva+k+4
    for (v,) in struct.iter_unpack('<i',d[trp+k:trp+k+n*4]):
        if ip+v in res: res[ip+v].append(ip-4)
        ip+=4
for g,nm in glob.items():
    types=set()
    for x in res[g]:
        for m in re.finditer(r'lea\s+r\w+,\[rip\+0x[0-9a-f]+\]\s+# 0x18([0-9a-f]+)',dis(x,0x90)):
            r=p.rtti(int(m.group(1),16))
            if 'CUIEvent' in r: types.add(r)
    print(nm,len(res[g]),'refs:',types)
