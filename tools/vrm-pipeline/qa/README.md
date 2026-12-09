# Verify Sofia assets

From this directory, run `npm ci` once, then `npm run check`. The check uses an installed Chrome or Chromium with a temporary browser profile. Set `CHROME_BIN` if your browser is outside the usual paths. The files load locally. Results are printed as JSON, and a failing assertion sets a nonzero exit status.

The default asset folder is `design/vrm/sofia/`. It contains `model.vrm`, `placeholder.vrm` and `motions/*.vrma`. The check runs the Khronos glTF validator, loads both models in Pixiv's renderer, applies all eight clips, checks the formal model's rig, face and hair, and writes transparent day/night images plus contact sheets for facial expressions and motions under `previews/`.

The JSON output includes a three-distance camera check and front-camera ray hits on the crown, cheeks, chest, shoulders, and palms while idle. Each hit records the first visible material, distance to the anchor bone, and surface offset in that raw VRM bone’s local space (millimetres). Hair dynamics report maximum joint rotation and collider overlap during 50 frames of pitching and tilting the head.

- `npm run preview` renders a work-in-progress model, including `portrait.png` with a 4° camera, lowered arms, a slight head tilt and gaze at the camera (80% happy and 20% blush). It uses `idle.vrma` to pose the standing figure and `wave.vrma` for the 900×1000 welcome image (65% happy and 25% blush) when those files are available.
- `npm run check -- --placeholder` verifies the placeholder and all eight clips independently.
- `npm run check -- --face-review /path/to/previous/model.vrm` renders `face-comparison.png`. The old and current faces share the same camera, light, pose, neutral expression and 20% blush. Each front and 35° three-quarter portrait is 900×900 pixels.
- `npm run check -- --head-review --out /path/to/review` renders `head-turnaround.png` at 0°, ±35°, ±65° and 180°. Add `--bare-head` to also render `bare-head-diagnostic.png` from the same six cameras. The diagnostic isolates the real skin shells and facial features, clips at the neck in world space, and suppresses hair cards, accessories and inverted outlines. It keeps the source texture alpha masks and leaves anatomical gaps visible.
- `npm run check -- --hair-motion-review --out /path/to/review` produces four close-up frames in `hair-motion-review.png` with the actual 60 Hz spring simulation. It reports the movement of indexed, skinned strand vertices in the head's coordinate system and the number of visibly changed pixels against the same pose with hair joints held at rest.
- `python3 tools/vrm-pipeline/qa/reference_portrait.py` (from the repository root, with Pillow) crops the original drawing and `previews/portrait.png` at equal pupil spacing into `previews/reference-comparison.png`. The source colours and proportions are preserved. For a different camera or drawing, supply the four pupil-centre coordinates with `--portrait-eyes X1 Y1 X2 Y2` or `--reference-eyes X1 Y1 X2 Y2`.
- `--assets /path/to/pack` selects a different pack. `--out /path/to/previews` changes the output directory.
- Add `--wait` to wait for missing required files during production.
