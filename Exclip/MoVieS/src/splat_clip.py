"""Write the rendered Gaussians as a MEMO Studio v3 native sequence."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np
from scipy.spatial.transform import Rotation


class SplatClip:
    def __init__(self, name, sample):
        root = Path(__file__).resolve().parents[1]
        studio = Path(os.getenv("MEMO_STUDIO", root.parent.parent / "MEMO-mine/apps/studio"))
        self.encoder = studio / "native-pack.mjs"
        if not self.encoder.is_file():
            raise FileNotFoundError(f"Set MEMO_STUDIO to the folder containing {self.encoder.name}")
        self.path = root / "out" / name / f"{name}.exclip"
        self.temp = TemporaryDirectory(dir=self.path.parent)
        self.folder = Path(self.temp.name)
        self.frames = []
        self.poses = []
        self.title = name.replace("_", " ")
        self.height, self.width = sample["images"].shape[-2:]
        self.fov = float(np.degrees(2 * np.arctan(0.5 / sample["fxfycxcy"][0, 1])))
        flip = np.diag([1., -1., -1.])
        for i, pose in enumerate(sample["C2W"]):
            self.poses.append(dict(timestamp=i/10, position=(flip @ pose[:3, 3]).tolist(),
                quaternion=Rotation.from_matrix(flip @ pose[:3, :3] @ flip).as_quat().tolist()))

    def add(self, pc):
        i = len(self.frames)
        frame = np.concatenate([v.detach().float().cpu().numpy() for v in
            (pc.xyz, pc.scale, pc.rotation, pc.color, pc.opacity)], axis=1).astype("<f4", copy=False)
        if not 0 < len(frame) <= 2_000_000 or frame.shape[1] != 14 or not np.isfinite(frame).all():
            raise ValueError(f"Invalid splats at frame {i}")
        if i == 0:
            preview = frame[:128, [0,1,2,3,4,5,10,11,12,13]].copy()
            preview[:,1:3] *= -1
            preview[:,3:6] = np.maximum(preview[:,3:6], 1e-8)
            self.preview = [row + [0,1] for row in preview.tolist()]
        raw = self.folder / "frame.f32"
        packed = self.folder / f"{i:06d}.packed.gz"
        frame.tofile(raw)
        job = json.dumps(dict(input=str(raw), output=str(packed)))
        proc = subprocess.run(["node", str(self.encoder)], input=job+"\n", text=True,
                              check=True, stdout=subprocess.PIPE)
        result = json.loads(proc.stdout)
        if result.get("count") != len(frame):
            raise RuntimeError(result)
        self.frames.append(dict(timestamp=i/10, file="native/"+packed.name, count=len(frame)))
        print(f"Packed splat frame {i+1}/{len(self.poses)} ({len(frame):,} Gaussians)", flush=True)

    def finish(self):
        if len(self.frames) != len(self.poses):
            raise ValueError("Incomplete splat sequence")
        scene = dict(version=3, name=self.title, duration=len(self.frames)/10,
            provenance="MoVieS dynamic Gaussian splats with estimated capture poses",
            gaussians=self.preview, tracks=[], native=dict(frames=self.frames, fov=self.fov,
            aspect=self.width/self.height, capture_poses=self.poses, splat_format="packed"))
        tmp = self.folder / "clip.tmp"
        with ZipFile(tmp, "w") as archive:
            archive.writestr("scene.json", json.dumps(scene, allow_nan=False))
            for frame in self.frames:
                archive.write(self.folder / Path(frame["file"]).name, frame["file"])
        tmp.replace(self.path)
        self.temp.cleanup()
        print("Saved", self.path, flush=True)
