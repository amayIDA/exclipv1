"""Build a local EXCLIP library from a folder of videos."""
import argparse, html, json, os, subprocess, sys, traceback
from pathlib import Path
from zipfile import ZipFile, BadZipFile
from concurrent.futures import ThreadPoolExecutor
from video_infer import BASE, Job, detect, track, poses, depth, release

from universal_pose import landmarks
from make_exclip import exporter_version
LIB = BASE / 'out/Ultra-Library'


def ready(j):
    try:
        manifest = json.loads((j.out/'completed.json').read_text())
        if manifest['version']!=exporter_version():return False
        files = manifest['files']
        if any((j.out/k).stat().st_size != v for k, v in files.items()):
            return False
        count = 0
        for name in files:
            if name.endswith('.exclip'):
                with ZipFile(j.out/name) as archive:
                    scene = json.loads(archive.read('scene.json'))
                    if abs(scene['source_timing']['nominal_fps'] - j.fps) > .0001:
                        return False
                    count += len(scene['native']['frames'])
        return count == j.n
    except (OSError, ValueError, KeyError, BadZipFile):
        return False


def gallery(jobs):
    cards = []
    for num, j in jobs:
        base = '../' + j.out.name
        parts = sorted(j.out.glob('Part-*/*.exclip')) if ready(j) else []
        links = []
        for i, p in enumerate(parts, 1):
            folder = f'{base}/{p.parent.name}'
            label = f'Part {i}' if len(parts)>1 else 'Explore'
            links.append(f'<p><a href="{folder}/Explore.html">{label} &#8599;</a> &nbsp; '
                         f'<a download href="{folder}/{p.name}">EXCLIP &middot; {p.stat().st_size/1e6:.0f} MB</a></p>')
        if parts:
            preview=parts[0].parent/'source'
            index=len(list(preview.glob('*.jpg')))//2
        else:
            preview=j.source
            index=j.n//2
        thumbnail=(preview/f'{index}.jpg').relative_to(LIB.parent).as_posix()
        thumb = f'<img src="../{thumbnail}" alt="">'
        if parts:
            thumb = f'<a href="{base}/Explore.html">{thumb}</a>'
        cards.append(f'<article>{thumb}<section><b>Video {num:02}</b>'
                     f'<p>{html.escape(j.video.name)}</p>{j.w} &times; {j.h} &middot; '
                     f'{j.fps:.4g} fps &middot; {j.n/j.fps:.2f} s'
                     f'{"".join(links) or "<p>Pending</p>"}</section></article>')
    page = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>EXCLIP library</title><style>
    body{background:#101716;color:#b7c4bf;margin:5vw;font:15px system-ui}
    main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:24px}
    article{background:#1d2826;border-radius:14px;overflow:hidden}section{padding:18px;overflow-wrap:anywhere}
    h1,b{color:white}b{font-size:20px}a{color:#9df2cd}img{width:100%;display:block}
    </style><h1>EXCLIP library</h1><main>""" + ''.join(cards) + '</main>'
    (LIB/'index.html').write_text(page, encoding='utf8')


def export(num, j):
    with (LIB/f'{num:02}.log').open('w') as log:
        return subprocess.run([sys.executable, '-u', '-X', 'faulthandler', 'make_exclip.py',
                               str(j.video), '--no-open'], stdout=log, stderr=subprocess.STDOUT).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--start-at', type=int, default=1)
    args = parser.parse_args()
    folder = args.folder.resolve(strict=True)
    os.chdir(BASE)
    LIB.mkdir(parents=True, exist_ok=True)
    jobs, errors = [], []
    videos = sorted(p for p in folder.rglob('*') if p.is_file() and
                    p.suffix.lower() in '.mp4 .mov .mkv .webm .avi .m4v .mts .mpg .mpeg .wmv'.split())
    if not videos:
        raise SystemExit('No videos found')
    for num, path in enumerate(videos, 1):
        try:
            j = Job(path,universal=True)
            j.extract()
            jobs.append((num,j))
            print(num, path.name, j.n, 'frames')
        except Exception:
            errors.append(path)
            traceback.print_exc()
    gallery(jobs)
    pending = {}
    for num, j in jobs:
        if num >= args.start_at and not ready(j):
            pending.setdefault(j.out, (num, j))
    with ThreadPoolExecutor(1) as pool:
        futures, retry = [], []
        for fn in (detect, track, landmarks, poses, depth):
            if not pending:
                break
            models = {}
            for num, j in list(pending.values()):
                print(fn.__name__, num, flush=True)
                try:
                    fn(j, models)
                except Exception:
                    traceback.print_exc()
                    del pending[j.out]
                    models.clear()
                    release()
                    # Retry independently with the single-file exporter.
                    retry.append((num,j))
                    continue
                if fn == depth:
                    futures.append((num, pool.submit(export, num, j)))
                    gallery(jobs)
            models.clear()
            release()
        futures.extend((num, pool.submit(export, num, j)) for num,j in retry)
        for num, future in futures:
            print('Export', num, 'exit', future.result())
            gallery(jobs)
    errors.extend(j.video for num,j in jobs if not ready(j))
    print('Unfinished:', errors)
    return int(bool(errors))


if __name__ == '__main__':
    sys.exit(main())
