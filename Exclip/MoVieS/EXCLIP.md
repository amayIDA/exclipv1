# Make an EXCLIP from a video

Double-click **Make-EXCLIP-from-Video.cmd**, select one video and wait for the comparison viewer to open. You can also drag a video onto the launcher. **Run-Video.cmd** and **Run-Full-FPS.cmd** use the same exporter.

From PowerShell in this folder, run

```powershell
.\Make-EXCLIP-from-Video.cmd "D:\Videos\My clip.mp4"
```

The default processes the whole video. To test a short section first, use

```powershell
.\Make-EXCLIP-from-Video.cmd "D:\Videos\My clip.mp4" --start 5 --seconds 3 --no-open
```

The command prints the output folder. Each video and selected time range has its own directory under `out\Ultra-EXCLIP-*`. Open `Explore.html` for the comparison. Keep the viewer with its source images and manual-data folder. The standalone `.exclip` inside each part can be opened in Memofoam. The custom camera controls described below are in the companion viewer.

**Walk** starts at the first camera position. Drag in the reconstruction to look around. Use WASD to move and Shift to move faster. The camera stays at the selected height. Collision checks use a grid derived from static samples near camera height. These checks can miss objects or block an opening. **Orbit / fly** lets you move freely, including Q and E for height. **Match source** follows the estimated camera path. **Compare source** hides or shows the synchronized source. **Reset** returns to the current frame's camera in manual mode.

## Convert a folder

Double-click **Make-EXCLIPs-from-Folder.cmd** to process the Videos folder under Downloads. Drag a different folder onto the launcher or pass its path from PowerShell.

```powershell
.\Make-EXCLIPs-from-Folder.cmd "D:\Videos"
```

The batch scans subfolders, checks completed exports and opens `out\Ultra-Library\index.html`. The gallery lists the most recently processed folder. Existing exports from other folders remain on disk. Running the same command after interruption reuses successful work. Exporter changes can cause repackaging. Run only one conversion at a time because the commands share inference caches.

## High quality by default

Both launchers now write to separate Ultra folders. Previous HQ and universal exports stay where they were. The companion viewer renders from the exported splats and synchronizes the source for comparison. Source timing and dimensions are preserved. Generated edges and surfaces beyond the view are estimates.

Fixed shots attach connected changes around a person's outline to that person when a farther object overlaps. Moving shots extend the fused background around the recorded field of view. Both paths use the local Big-LaMa checkpoint at `../../MEMO-mine/models/big-lama.pt` to estimate missing colors when available. The exporter falls back to OpenCV inpainting if the checkpoint is unavailable. No download is required for this step. Each part's `reconstruction.json` reports the numbers of pixels filled by each method when used. These counts include intermediate layers. Hidden geometry is approximate, especially when walking past the original subject.

For fixed shots, the exporter orients elongated splats along surface slopes and estimates a second depth layer behind foreground boundaries. For camera pans it reprojects complete keyframes to a common angular grid. For camera translations it checks the nearest visible background surface before inserting detail. It uses separate depth estimates near overlapping subject boundaries. These steps cost extra memory and processing time. A larger file or more splats alone does not guarantee a better image.

## What adapts to the video

Each shot uses camera estimates and tracked features to decide whether the view is fixed or moving. For a fixed camera, the exporter selects a persistent background from multiple frames and separates changing pixels. For a moving camera, the exporter combines observed surfaces in 3D, with a separate method for pans with very little translation. Both paths preserve each detected region's own depth. Person detections with sufficient landmarks use tracked limb-length estimates to refine depth. Tracking restarts at cuts. Clips without a person skip that step.

Each part includes `reconstruction.json` with the selected camera mode, pose coverage, estimated translation relative to depth, and approximate obstacle cells. The camera classification and limited-parallax flag are heuristics. A stationary camera or rotation alone gives very little evidence about hidden surfaces. The viewer fills gaps with estimated color, so moving far from the recorded path can reveal holes, stretched textures and soft borders. The person pass fits visible depth to estimated limbs. It cannot recover an unseen face or create a complete textured body. There are no camper-specific dimensions, paths or asset templates in the automatic exporter.

The exporter preserves decoded frame dimensions and uses the video's reported FPS as a constant timeline. Variable-rate footage can drift relative to audio. Detected cuts and large exports produce separate parts, selectable in the viewer. The exporter checks each part with Memofoam before opening it.

Choose the original footage for the best result. The demo's small input MP4 contains only 13 frames at 518 × 294. The full motocross sequence is also available locally as `temp\Motocross-1080p.mov`.

The automatic pipeline combines multi-view estimates with a separate detail pass at up to about 540,000 depth samples per frame. It uses the source RGB pixels for the subject and prioritizes fine edges when the 2 million splat limit requires subsampling. Large scenes can need multiple files and may play below the video's frame rate on slower hardware.

Repeat selections reuse completed results. Use `--rebuild` to regenerate splats and the viewer from cached inference. Use `--legacy` with the single-video command to run the prior atlas exporter in its original `out\EXCLIP-*` folder. The original 13-frame preview is available through `.\.venv\Scripts\python.exe run_video.py --preview --open`.

This setup uses the local CUDA environment, MoVieS and VGGT weights, Torchvision Mask R-CNN and Keypoint R-CNN, SAM 2 in the sibling MEMO-test folder, and Memofoam Studio dependencies in MEMO-mine. Keep those installations available. Torchvision may download missing weights on first use. Inference runs locally. Source frames, intermediates and scene files can require several gigabytes.

Automatic masks, depth and camera estimates can vary with subject motion. Unseen surfaces are approximate. The comparison view is most faithful close to the capture path.

## Smaller lossless copies

Drag original Ultra EXCLIP files from their Part folders onto `Compact-Ultra.cmd`. The command writes separate copies under `out/Ultra-Compact` and refuses to overwrite an existing result. It uses the local Memofoam Studio decoder to compare the environment, every frame, timing, camera data and any audio before publishing each file. The originals and companion viewer stay unchanged.

The compact files use `native.container.layout = ultra-v1`. Open them with the updated local Studio source including `src/ultraCompact.ts` and its loader in `src/codec.ts`. Older builds require the original files. A fixed shot may include a shared geometry table. Each frame stores exact color bytes, optional table references and the remaining geometry in reversible byte planes. Every frame can be read independently.

### Second lossless format

Drop original Ultra files onto `Compact-Ultra2.cmd` to write verified copies under `out/Ultra-Compact2`. Use the original Ultra exports as inputs. Both compact layouts are supported by the updated local Memofoam Studio reader. Other builds may need the original files.

Version 2 codes differences between the stored half-float color bits and predicts position changes in blocks of 32 samples. Integer corrections preserve all coordinates on the original Ultra grid, including negative zero. The same encoding applies to the environment. Each frame still supports direct seeking.

For the four comparison clips run `.venv\Scripts\python.exe compact_web.py` from the MoVieS folder. Open [the first compact set](http://127.0.0.1:5187/current/0/) or [the second set](http://127.0.0.1:5187/smaller/0/). The menu includes file sizes. The viewer reads ranges of the EXCLIP directly and uses the original export folders for optional source comparison. The server listens only on this computer.

### Third lossless format

Drop original Ultra files from their Part folders onto `Compact-Ultra3.cmd`. Keep the matching source folder beside each original during conversion. The converter writes verified copies to `out/Ultra-Compact3`. The updated local Studio reader supports `ultra-v3`. Older readers may require the originals.

The archive contains recoverable full source frame pixels, including regions that may be hidden in the 3D view. Treat it as sensitive as the source frames when sharing. Playback needs only the EXCLIP and a compatible decoder. The local comparison page uses the source JPEGs for its separate source panel.

Each frame stores a reversible color transform, projection indices and exact corrections to the predicted half-float color bits. Fixed shots share a reference image every 32 frames. A direct seek needs at most one reference image and the geometry dictionary. Geometry and the environment use the second format's lossless predictions. The exporter checks all frames against the original through the Studio decoder before renaming a partial file.

Run `.venv\Scripts\python.exe compact_web.py --v3` to host [the four third-format test clips](http://127.0.0.1:5188/v3/0/) locally.

### Fourth lossless format and 2160p viewing

Drag original Ultra EXCLIPs onto `Compact-Ultra4.cmd` with each matching source folder still in place. Copies go to `out/Ultra-Compact4`. Camera rays predict positions from depth and pixel locations. The encoder stores integer corrections and uses either embedded JPEG data or reversible color differences for prediction. The reader uses the bundled @jsquash/jpeg 1.6.0 decoder for consistent JPEG samples. Like version 3, these files contain recoverable source images. Keep the originals for older players. The exporter compares decoded data against the full original and publishes only exact matches.

Start `.venv\Scripts\python.exe compact_web.py --v4` for [the local Memofoam viewer](http://127.0.0.1:5189/v4/0/). A dropdown selects the four test clips. Two background workers decode frames for the web viewer. The EXCLIP can be opened independently in the updated Studio. The comparison panel uses the original source folder.

The upper right button toggles 2160p presentation. The slider controls contrast enhancement. The enhanced mode uses a 3840 × 2160 drawing buffer for 16:9 views, scales to fit other aspect ratios, increases splat overlap and applies edge-aware smoothing and local contrast in a GPU shader. It defaults on for version 4. This display effect does not modify any archive data. It cannot recover details beyond the capture or add new camera angles. Disable it to see the standard rendering or reduce GPU load. XR and pixel mode bypass the postprocessing shader.

### Waves

The Waves toggle controls depth-aware ripples around the projected moving subject. Move away from the recorded viewpoint to reveal them. Return to Match source to fade them out. The effect uses the reconstructed surfaces and leaves archive data unchanged.

### Living Memory

Run `.venv\Scripts\python.exe compact_web.py --living` and open [Camper](http://127.0.0.1:5190/living/0/). The local demo uses the four Compact 4 clips. Walk is selected and playback loops. Drag to look around and use WASD to move. Orbit / fly rotates around a sampled surface under the pointer when available. Match source eases back to the recorded path. Dragging the scene or pressing a movement key interrupts the return. Move the pointer or press Tab to reveal hidden controls.

The Living Memory toggle in Memofoam enables adaptive motion, scene-relative background fade, depth-sensitive lighting and quiet moments. Moving smoke can also produce ripples. Haze, parallax and peripheral softness are visual approximations. Leave 2160p on for the full postprocessing pass. Standalone Studio can enable the visual mode on compatible native clips. The custom walkthrough, return behavior, automatic playback and generated ambience are features of the web companion.

The camper demo offers separate generated forest and campfire ambience via Sound off / Sound on. The fire is positioned in this scene using a sample of the fire pit depth. The files in temp/ambience are external to the EXCLIP. Other clips do not inherit camper sounds.
