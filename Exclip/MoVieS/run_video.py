"""Export the full scene by default. Use --preview for the old 13-frame render."""
import argparse
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "extensions/vggt"))
N = 13


def sample(path, start, seconds):
    import cv2
    import numpy as np
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not cap.isOpened() or fps <= 0 or total <= 0:
            raise ValueError("Cannot read this video. Try exporting as H.264 MP4.")
        first = round(start * fps)
        stop = min(total, first + round(seconds * fps)) if seconds else total
        if stop - first < N:
            raise ValueError("Select a section with at least 13 frames. Check the start time.")
        indices = np.linspace(first, stop - 1, N).round().astype(int)
        frames = []
        position = 0
        for target in indices:
            if target - position > 90:
                if not cap.set(cv2.CAP_PROP_POS_FRAMES, int(target)):
                    raise ValueError("Cannot seek in this file. Try a trimmed MP4.")
                position = target
            while position < target:
                if not cap.grab():
                    raise ValueError("Video ended early. Try a shorter section.")
                position += 1
            ok, frame = cap.read()
            if not ok:
                raise ValueError(f"Could not decode frame {target}. Try a shorter section.")
            position += 1
            if not frames:
                h, w = frame.shape[:2]
                # Fit the demo's pixel budget and VGGT's 14-pixel patch grid.
                scale = min(518 / max(w,h), math.sqrt(518 * 294 / (w*h)))
                size = tuple(max(14, round(d * scale / 14) * 14) for d in (w,h))
                if min(size) < 112:
                    raise ValueError("Extreme aspect ratio. Crop the video to a standard frame.")
                print(f"Sampling {first/fps:.2f} to {stop/fps:.2f} s at {size[0]} x {size[1]}")
            rgb = cv2.cvtColor(cv2.resize(frame, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
            frames.append(rgb)
        return np.stack(frames).transpose(0,3,1,2).astype('float32') / 255
    finally:
        cap.release()


def prepare(images, dest):
    import numpy as np
    import torch
    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file
    from vggt.models.vggt import VGGT
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable. Check the NVIDIA driver.")
    checkpoint = hf_hub_download("facebook/VGGT-1B", "model.safetensors", local_files_only=True)
    with torch.inference_mode():
        model = VGGT(enable_depth=False, enable_point=False, enable_track=False)
        weights = load_file(checkpoint)
        model.load_state_dict({k: weights[k] for k in model.state_dict()}, strict=True)
        del weights
        model.eval().cuda()
        with torch.autocast("cuda", dtype=torch.bfloat16):
            pose = model(torch.from_numpy(images).cuda())["pose_enc"]
        extr, intr = pose_encoding_to_extri_intri(pose.float(), images.shape[-2:])
        w2c = torch.eye(4).repeat(N, 1, 1)
        w2c[:, :3] = extr[0].cpu()
        c2w = (w2c[:1] @ torch.linalg.inv(w2c)).numpy()
        h, w = images.shape[-2:]
        k = intr[0].cpu().numpy()
        params = np.stack([k[:,0,0]/w, k[:,1,1]/h, k[:,0,2]/w, k[:,1,2]/h], axis=1)
        if not np.isfinite(c2w).all() or not np.isfinite(params).all() or (params[:,:2] <= 0).any():
            raise ValueError("Camera estimation failed. Try a different continuous shot.")
        np.savez(dest, images=images, C2W=c2w, fxfycxcy=params)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, nargs="?")
    parser.add_argument("--start", type=float, default=0)
    parser.add_argument("--seconds", type=float, default=3, help="0 samples the entire file")
    parser.add_argument("--open", action="store_true", help="Open results in Explorer")
    args = parser.parse_args()
    if args.video is None:
        import tkinter as tk
        from tkinter import filedialog, simpledialog
        window = tk.Tk()
        window.withdraw()
        path = filedialog.askopenfilename(title="MoVieS - Select one continuous shot",
            filetypes=[("Video", "*.mp4 *.mov *.mkv *.avi *.webm *.m4v *.mts"), ("All files", "*.*")])
        if not path:
            return
        args.video = Path(path)
        args.start = simpledialog.askfloat("MoVieS", "Start time in seconds", initialvalue=0, minvalue=0)
        if args.start is None:
            return
        args.seconds = simpledialog.askfloat("MoVieS", "Seconds to sample (0 = rest of video)\n13 frames total. Short shots work best.", initialvalue=3, minvalue=0)
        window.destroy()
        if args.seconds is None:
            return
    if not args.video.is_file() or not all(math.isfinite(x) and x >= 0 for x in (args.start,args.seconds)):
        raise ValueError("Choose a video file and nonnegative times in seconds.")
    name = re.sub(r'[^a-zA-Z0-9_-]+', '_', args.video.stem)[:44] + datetime.now().strftime('_%Y%m%d_%H%M%S_%f')
    dest = ROOT / "resources" / "DAVIS" / (name + ".npz")
    dest.parent.mkdir(parents=True, exist_ok=True)
    print("[1/3] Reading", args.video)
    images = sample(args.video, args.start, args.seconds)
    print("[2/3] Estimating cameras with VGGT on the GPU...")
    prepare(images, dest)
    import torch
    torch.cuda.empty_cache()
    print("[3/3] Rendering with MoVieS...")
    subprocess.run([sys.executable, "-u", "src/infer_davis_nvs.py", "--name", name, "--exclip"], cwd=ROOT, check=True)
    result = ROOT / "out" / name
    print("Finished:", result / "output_render.mp4")
    if args.open:
        os.startfile(result)


if __name__ == "__main__":
    if "--preview" not in sys.argv:
        from make_exclip import main
    else:
        sys.argv.remove("--preview")
    try:
        main()
    except (ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
