from pathlib import Path
from zipfile import ZipFile
import json,base64
root=Path('out/World-Pilot')
data=root/'manual-data'
data.mkdir(exist_ok=True)
with ZipFile(root/'Shared-World-13-18.exclip') as src, ZipFile(root/'Manual-Camera.exclip','w') as out:
    s=json.loads(src.read('scene.json'))
    s['name']='Field ride • Manual camera'
    n=s['native']
    poses=n.pop('capture_poses')
    # The offline player only uses a pose on explicit user request.
    (data/'scene.js').write_text('window.manualScene='+json.dumps(s)+';window.bookmarks='+json.dumps(poses)+';',encoding='utf8')
    n['capture_poses']=[dict(poses[0],timestamp=f['timestamp']) for f in n['frames']]
    out.writestr('scene.json',json.dumps(s))
    for k in src.namelist():
        if k=='scene.json': continue
        b=src.read(k)
        out.writestr(k,b)
        if k==s['audio']:
            (data/'audio.m4a').write_bytes(b)
        else:
            name='world' if k.startswith('environment/') else str(int(Path(k).name.split('.')[0]))
            (data/(name+'.js')).write_bytes(b'window.manualChunk("'+name.encode()+b'","'+base64.b64encode(b)+b'");')
