# Debloat Technical Audit — 2026-12-10

## Baseline

- Repository: `C:\Users\DELL\amzloss`
- Branch: `main`
- HEAD before this upgrade: `9cf4e99 Stabilize scan metrics with multi-frame averaging`
- Working tree before edits: clean.
- Active scan/runtime JavaScript: `app.js` loaded by `scan.html`, `index.html`, `survey.html`, and `results.html`; `results.html` also contains a large duplicate inline routine/AI implementation.
- Active Results styling: `results.html` contains page-local dark CSS; shared styles are in `style.css` and `style-v2.css`. This duplication is a source of layout drift.
- Camera: `getUserMedia({ video: { facingMode: "user" } })`; MediaPipe Face Landmarker from jsDelivr, VIDEO mode, one face.
- AI: the current checked-in frontend calls the Cloudflare Worker directly from `app.js` and separately from the inline Results script. The checked-in frontend does not contain the requested Groq → OpenRouter → Gemini provider chain; that fallback must remain a Worker concern.

## Confirmed problems and evidence

1. **Fixed scan overwrite** — `app.js:initScan()` writes `symmetryScore: 85`, `puffiness: "moderate"`, `target: "Jawline"`, and `livenessScore: 100` on completion. This can replace genuine scan data.
2. **Measurement buffer contamination** — `metricsBuffer` is created in `startCameraScan`, but metrics are pushed on every accepted liveness frame. Smile and head-turn frames are therefore included in geometry measurements.
3. **Frame count is not unique-frame validation** — the loop counts animation frames, not `video.currentTime`/decoded frame changes.
4. **Single-frame/unstable face-shape geometry** — face shape is classified from instantaneous geometry; the current code uses arbitrary boundaries and then previously used a mode of per-frame labels. It must classify aggregated continuous geometry once.
5. **Unsupported jawline name/formula** — `distance(234,454) / distance(33,263)` compares cheek width with eye distance. It is not a validated jawline ratio and must not be presented as one.
6. **Arbitrary score calibration** — jawline score uses `/ 1.35 * 100`; no calibration evidence exists.
7. **Fabricated UI defaults** — `renderAnalysisScorecard()` falls back to 85 symmetry, 1.2 jaw ratio, fixed zone scores, Oval, and tile values when data is absent.
8. **AI is asked to generate facial scores** — both the inline Results prompt and the app prompt request AI zone numerical analysis. Measurements must come only from the validated engine; AI may explain them.
9. **Puffiness is fabricated** — scan completion stores `puffiness: "moderate"`; no independent puffiness algorithm exists.
10. **Camera metadata timing** — resolution is checked before `loadedmetadata`/video dimensions are guaranteed.
11. **Duplicate Results implementations** — `results.html` has its own `normalizeRoutine`, `askCurator`, duration logic, fallback routine, and renderer while `app.js` has another. This has caused loading and missing-exercise regressions.
12. **Results CSS duplication** — Results uses page-local CSS instead of a single scoped shared component style, increasing selector conflicts and layout regressions.
13. **Liveness state and measurement state are coupled** — completion is based on liveness state plus frame count, but there is no explicit neutral-return/stability stage after the interaction challenge.
14. **No stable result schema** — `scanResults` is written in multiple shapes and lacks scan ID, timestamp, algorithm version, accepted frame count, variability, quality, confidence, validation status, and limitations.
15. **No missing-data state** — Results displays successful-looking defaults when valid scan data is missing.
16. **Privacy mismatch** — camera pixels remain local, but survey data and derived scan data are sent to the Worker/AI request. The UI currently makes a broad local-only claim.

## Current scan data flow

`scan.html` start button → `app.js:startCameraScan()` → camera stream → MediaPipe landmarks → quality box/liveness drawing → `calculateFacialMetrics()` → metrics buffer/localStorage writes → Complete button → `initScan()` writes a second fixed result → `results.html` reads `scanResults` → inline Results AI request and routine rendering.

## Current measurement formulas

- Eye level: eye-line angle difference scored with a 0.25 scale.
- Nose: absolute nose x minus cheek midpoint scored with 0.25 scale.
- Mouth: left/right mouth y difference scored with 0.25 scale.
- Jaw angle: difference between two angles around landmark 152.
- Brow arch: landmark 105/334 y difference scored with 0.1 scale.
- Cheeks: difference between distances 234→1 and 454→1 scored with 0.12 scale.
- Symmetry: arithmetic mean of the six derived scores.
- Current face shape: distances 10→152, 103→332, 234→454, 172→397 with arbitrary thresholds.
- Current jawline ratio: cheek span 234→454 divided by eye span 33→263; this is mislabeled.

## Recommended repair order

1. Establish one validated scan-result schema and stop fixed overwrite/default success values.
2. Wait for camera metadata; separate challenge, neutral return, and measurement collection.
3. Collect unique decoded neutral frames only; reject poor quality, pose, expression, missing/occluded landmarks, and multiple faces.
4. Aggregate continuous measurements with median/trimmed statistics and variability; classify face shape once from aggregated geometry.
5. Keep raw supported measurements distinct from descriptive scores. Mark unsupported jawline/puffiness fields unavailable.
6. Make Results consume only validated scan data and show an incomplete/uncertain state otherwise.
7. Send immutable measurements to AI; remove AI-generated numerical measurement authority. Keep AI responsible for explanation and routines.
8. Consolidate duplicate Results logic and add deterministic fixtures/tests for noise, pose, resolution, aspect ratio, missing landmarks, and smile contamination.

## Tests required

- Identical landmark fixture produces identical result.
- Small landmark noise remains within expected tolerance.
- Different video resolutions/aspect ratios produce equivalent normalized measurements.
- Smile/head-turn frames are excluded from measurement buffer.
- Missing landmarks, multiple faces, poor lighting, occlusion, and unstable variance reject the scan.
- Face shape is classified once from aggregate geometry and returns uncertainty for boundary cases.
- Empty/invalid storage never renders a successful analysis.
- AI/provider failure preserves the validated scan result and only falls back to a safe routine.
- Desktop/mobile Results layouts are checked at 320px, 768px, and desktop widths.
