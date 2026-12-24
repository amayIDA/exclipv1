from compact3_exclip import *
for f in Path('out/Ultra-Compact3').glob('*/Part-001/*.exclip'):
 z=ZipFile(f);s=json.loads(z.read('scene.json'));nat=s['native'];w,h=nat['rasterization']['reference_size']
 i=5;row=nat['frames'][i];n=row['count'];b=z.read(row['file']);a=gzip.decompress(b);m=int.from_bytes(a[4:8],'little');offset=8
 print(f.stem,len(b),n,m)
 for key,size in [('rgb',3*w*h),('index',4*m),('error',6*n),('dict',4*n if nat['container'].get('geometryCount') else 0),('slope',2*((m+31)//32)),('x',4*m),('y',4*m),('z',4*m),('scale',14*m)]:
  print(key,len(gzip.compress(a[offset:offset+size],4)),end=' ')
  offset+=size
 print()
