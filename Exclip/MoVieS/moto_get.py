import requests,struct,zipfile,io,concurrent.futures
from pathlib import Path
root=Path('temp/moto');root.mkdir(exist_ok=True)
url='https://data.vision.ee.ethz.ch/csergi/share/davis/DAVIS-2017-trainval-Full-Resolution.zip'
def get(a,b):
    r=requests.get(url,headers={'Range':f'bytes={a}-{b}'},timeout=60)
    assert r.status_code==206 and len(r.content)==b-a+1,(r.status_code,r.headers)
    return r.content
class Remote(io.RawIOBase):
    pos=0
    size=2956935323
    def tell(self):return self.pos
    def seek(self,off,whence=0):
        self.pos=[0,self.pos,self.size][whence]+off;return self.pos
    def read(self,n=-1):
        stop=self.size if n<0 else min(self.size,self.pos+n)
        if stop<=self.pos:return b''
        d=get(self.pos,stop-1);self.pos=stop;return d
    def seekable(self):return True
with zipfile.ZipFile(Remote()) as z:
    items=[f for f in z.infolist() if '/motocross-bumps/' in f.filename and f.filename.endswith(('.jpg','.png'))]
    print(len(items),items[0],items[-1])
    blocks=[]
    for f in sorted(items,key=lambda f:f.header_offset):
        if not blocks or f.header_offset>blocks[-1][1]+3000:blocks.append([f.header_offset,0,[]])
        blocks[-1][1]=f.header_offset+f.compress_size+500
        blocks[-1][2].append(f)
    print(len(blocks))
    def save(block):
        import zlib
        a,b,ls=block;data=get(a,b)
        for f in ls:
            j=f.header_offset-a
            start=j+30+sum(struct.unpack_from('<HH',data,j+26))
            raw=data[start:start+f.compress_size]
            if f.compress_type==8:raw=zlib.decompress(raw,-15)
            assert zlib.crc32(raw)==f.CRC
            (root/Path(f.filename).name).write_bytes(raw)
    list(concurrent.futures.ThreadPoolExecutor(4).map(save,blocks))
