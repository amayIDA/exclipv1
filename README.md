# EXCLIP

Convert a video into an explorable Gaussian splat sequence and play it in Memofoam. Includes the Ultra exporter, folder conversion, compact archive tools, Studio, comparison viewer, Living Memory and depth-aware Waves.

## Clone and build

Use Git with submodules, Node.js and npm. The folder layout keeps the relative paths used by the exporter.

```powershell
git clone --recurse-submodules https://github.com/amayIDA/exclipv1.git
cd exclipv1
cd MEMO-mine/apps/studio
npm ci
npm run build
cd ../../../Exclip/MoVieS
node viewer/build.cjs temp/test
```

## Prepare video inference

The local Windows setup used Python 3.10, CUDA-enabled PyTorch and an NVIDIA GPU. From Exclip/MoVieS create the environment expected by the launchers.

```powershell
py -3.10 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install torch==2.10.0 torchvision==0.25.0 --index-url https://download.pytorch.org/whl/cu128
python -m pip install -r settings/windows-environment.txt --extra-index-url https://download.pytorch.org/whl/cu128 -f https://data.pyg.org/whl/torch-2.10.0+cu128.html
python -m pip install hydra-core iopath
```

[Windows package versions](Exclip/MoVieS/settings/windows-environment.txt) record the original installation. CUDA extensions may need matching wheels or a local compiler. The upstream training setup has separate requirements. VGGT and SAM 2 source are pinned as submodules. On an existing clone run `git submodule update --init --recursive`.

Prepare these weights separately. Paths below are relative to the repository root.

- [MoVieS](https://huggingface.co/chenguolin/MoVieS) at `Exclip/MoVieS/resources/movies_ckpt.safetensors`.
- [VGGT-1B](https://huggingface.co/facebook/VGGT-1B) in the default Hugging Face cache. Run `hf download facebook/VGGT-1B model.safetensors` under the inference account. The exporter checks the local cache.
- [SAM 2.1 large](https://github.com/facebookresearch/sam2) at `MEMO-test/.sam2-checkpoints/sam2.1_hiera_large.pt`.
- Optional LaMa background fill at `MEMO-mine/models/big-lama.pt`. Torchvision may fetch detection and pose weights on first use.

## Export and play

From Exclip/MoVieS run a short test first.

```powershell
.\Make-EXCLIP-from-Video.cmd "D:\Videos\sample.mp4" --seconds 3
```

Omit the duration to process the entire video. Open the generated Explore.html for manual movement, source matching and comparison. See the [export and playback guide](Exclip/MoVieS/EXCLIP.md) for batch processing and compact archives.

The four-slot Living Memory demo server expects local Compact 4 exports matching the test naming conventions in [compact_web.py](Exclip/MoVieS/compact_web.py). It returns 404 for empty slots. Personal footage, generated EXCLIPs, Studio music, model weights, caches and the separate Memofoam job backend are excluded. The standalone exporter uses Studio's local viewer and codec. Studio job management requires the separate backend.

## Attribution

Based on [MoVieS](https://github.com/chenguolin/MoVieS/tree/77262fac6724a12c0b133a4fee10e62772db6d0f). See the [upstream README](Exclip/MoVieS/README.md) and [MoVieS license](Exclip/MoVieS/LICENSE). Third-party models, data and submodules have their own license terms.
