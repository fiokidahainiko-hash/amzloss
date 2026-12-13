# Debloat Phase 2.1 — Measurement validation and calibration

Measurement schema: `MEASUREMENT_VERSION = "3.1.0"` (`guided-scan.mjs`).
Capture state machine: `ALGORITHM_VERSION = "3.0.0"`.

This phase changes no measurement formula and no classification threshold. It
adds evidence collection and separates six different things that were previously
easy to read as one.

Nothing was pushed or deployed. No camera image, video, or raw landmark
coordinate is stored in the diagnostic report.

## Phase 1 — Audit of the current measurements

All geometry is 2D landmark geometry from a camera frame. Values are
normalized image fractions, corrected for camera aspect ratio on horizontal
distances. They are not centimetres.

### Raw distances (`calculateFacialMetrics`)

| Field | Landmarks | Meaning |
| --- | --- | --- |
| `cheekWidth` | 234 → 454 | Largest horizontal cheek span; the denominator for most ratios |
| `jawWidth` | 172 → 397 | Lower-jaw span |
| `faceLength` | 10 → 152 | Forehead point to chin |
| `upperFaceWidth` | 103 → 332 | Upper-face span |
| `lowerFaceHeight` | 1 → 152 | Nose point to chin |
| `eyeWidth` | 33 → 263 | Outer eye-corner span |
| `mouthWidth` | 61 → 291 | Mouth-corner span |
| `noseOffsetFromMidline` | 1 vs midpoint of 234/454 | Absolute horizontal nose offset |

### Ratios

`faceLengthToCheekWidth`, `jawToCheekWidth`, `upperFaceToCheekWidth`,
`jawToLowerFaceHeight`, `eyeToCheekWidth`, `mouthToCheekWidth`.

### Left–right landmark deviations (`asymmetry.zones`)

Each value is an absolute left/right landmark difference divided by cheek
width, not a score:

- `eyes`: `abs(y33 − y263) / cheekWidth`
- `nose`: `abs(x1 − midlineX) × aspect / cheekWidth`
- `mouth`: `abs(y61 − y291) / cheekWidth`
- `jaw`: `abs(d(234,172) − d(454,397)) / cheekWidth`
- `brows`: `abs(y105 − y334) / cheekWidth`
- `cheeks`: `abs(d(234,1) − d(454,1)) / cheekWidth`

`zonePercent` is the same fraction × 100 for display. `medianPercent` is the
median across zones.

**Data-integrity correction:** landmark 334 is used by the brow deviation but is
not part of the guarded landmark list at the top of `calculateFacialMetrics`.
It is now validated immediately before use. If it is missing or non-finite, only
`asymmetry.zones.brows` and `asymmetry.zonePercent.brows` become `null`; the
other zones, the ratios, and the classification still calculate. Missing data is
never replaced with zero. No formula or threshold changed.

### Heuristic face-shape tendency

`classifyFacialShapeGeometry` reports:

- `longer` when `faceLength / cheekWidth ≥ 1.65`
- `shorter` when `faceLength / cheekWidth ≤ 1.2`
- otherwise `intermediate`, with label
  `Intermediate / not reliably classifiable` and confidence `none`
- `widthPattern` from `upperFace / cheek − jaw / cheek`:
  `≥ 0.10` upper wider, `≤ −0.10` jaw wider, plus descriptive cheek/jaw bands
- confidence `low` only for a non-intermediate tendency; `none` otherwise

A session tendency is shown only when both frontal captures agree. Disagreement
is explicitly inconclusive.

### Repeatability (`repeatabilityFromCaptures`)

Compares only the **first and last frontal capture of the same scan**:

- `landmarkDeviation`: median 2D landmark distance ÷ face width
- `poseDeviation`: max absolute yaw and roll difference, in degrees
- `ratioDeviation`: absolute difference in `jawWidth / cheekWidth`

Severity is the largest ratio of each deviation to its limit
(`0.022`, `4.5°`, `0.06`): `≤ 1` Repeatable, `≤ 1.5` Moderately repeatable,
otherwise Variable. Missing captures are `Not available`.

### The six separate dimensions

These are recorded and displayed separately and are never merged into one score:

1. **Capture quality** — face width in frame, brightness, clipped highlights,
   centring, stability flag.
2. **Landmark tracking stability** — median-absolute-deviation of yaw, roll, and
   width across the accepted frames of a stage.
3. **Within-session frontal agreement** — the first-to-final comparison above.
4. **Between-session repeatability** — new `compareScanSessions`, across
   independent scans. Not implemented before this phase.
5. **Face-shape classification confidence** — `low` / `none`, plus cross-capture
   agreement. Not accuracy.
6. **Anatomical measurement accuracy** — not established. Requires a calibrated
   reference, which this project does not have.

## Phase 2 — Development diagnostics

Implemented in `guided-scan.mjs` (mirrored into `guided-scan.js`) and `app.js`:

- `buildMeasurementDiagnostic(session, metrics, context)` builds a sanitized
  report: session id, algorithm and measurement versions, camera resolution and
  aspect, viewport, accepted/rejected/duplicate/unstable frame counts and
  rejection reasons, per-stage pose, tracking MAD, image quality, landmark
  completeness, initial/final/session proportions, tendency, confidence,
  validation status, and within-session agreement.
- `compareScanSessions(scans)` compares independent scans and returns mean,
  median, population standard deviation, min, max, range, relative variation
  (SD / |mean|) for each ratio, the tendency counts, and every rejected scan
  with its reason.
- `app.js` stores diagnostics in `localStorage["debloatMeasurementDiagnostics"]`
  (capped at 20) **only** when `?measureDebug=1` or on `localhost`/`127.0.0.1`.
- `scanResults.frameStats` now keeps the same counters with the saved scan.

The report contains no image, video, or raw landmark coordinates. It is never
added to the AI request; the AI still receives only the validated summary.

### Using it

Open the scan page on localhost or with `?measureDebug=1`, complete scans, then
in the browser console:

```js
DebloatMeasurementDiagnostics.all()      // every stored report
DebloatMeasurementDiagnostics.latest()   // the most recent report
DebloatMeasurementDiagnostics.compare()  // between-session statistics
DebloatMeasurementDiagnostics.export()   // download sanitized JSON
DebloatMeasurementDiagnostics.clear()    // delete local reports
```

`export()` and `download()` are the same action.

## Phase 3 — Five-scan repeatability protocol

Run five separate scans with:

- the same camera and browser;
- the same lighting;
- the same camera distance;
- the same head position and neutral expression;
- a short break between scans so each starts fresh.

For each scan record: validation status, accepted and rejected frame counts with
reasons, both frontal poses, brightness, face width, the six ratios, initial and
final tendency, confidence, and within-session agreement.

Then run `DebloatMeasurementDiagnostics.compare()`. Read:

- mean and median per ratio — the central estimate;
- standard deviation and range — absolute spread;
- relative variation — spread as a fraction of the mean, for scale-free
  comparison between ratios;
- tendency counts — classification agreement;
- rejected scans and why.

Do not treat a matching tendency label as proof of accuracy. A unanimous label
can still sit on unstable ratios, and disagreement is evidence the heuristic is
not stable for that person.

## Phase 4 — Camera condition matrix

Repeat the same scan under each condition, one change at a time:

| Condition | Change |
| --- | --- |
| A | Bright, even lighting (baseline) |
| B | Lower lighting |
| C | Light from one side |
| D | Camera slightly closer |
| E | Camera slightly farther |
| F | Small head rotation (about 5–10°) |
| G | Different camera resolution |
| H | Different browser viewport dimensions |

Compare each condition with A using the ratios and their deviations. If a
measurement moves only under a lighting or pose change, that is a capture or
pose sensitivity, not a change in facial structure. Viewport-only changes must
not alter stored values; resolution changes within the same aspect ratio must
not alter ratios.

## Phase 5 — Classification validation

The classifier is heuristic and stays heuristic.

- Check whether the same person keeps `longer`, `shorter`, or `intermediate`
  across the five scans.
- Check how close the length/cheek ratio sits to `1.65` and `1.2`. Near a
  boundary, expect the label to flip; that is honest uncertainty, not a bug.
- Do not widen thresholds to force agreement. Do not force a category.
- Without an independent reference dataset, no scientific face-shape accuracy
  claim is permitted.

## Phase 6 — Within-session versus between-session

- The Results ring and the stored `repeatability` field are **within-session**:
  first versus last frontal capture of one scan. The wording now says this.
- Long-term or between-session repeatability is **not** claimed from one scan.
  `compareScanSessions` is the separate method, and it needs several completed
  scans.
- A single scan cannot measure day-to-day stability.

## Phase 7 — What real reference validation would require

Not available in this repository, and not invented here. To establish anatomical
accuracy you would need:

1. **A scale reference.** Calibrated frontal imaging with a known-size reference
   in the same plane as the face (scale bar, stereo pair, or photogrammetry),
   so pixels map to millimetres. A normal selfie is not calibrated 3D geometry.
2. **An independent measurement.** Calipers, a validated 3D scan, or
   professionally measured photographs, taken by a trained person following a
   written protocol, with repeat measurements to estimate their own error.
3. **Matching definitions.** The reference must measure the same landmarks the
   app uses (234/454, 172/397, 10/152, and so on), not a different facial
   convention.
4. **A consenting sample.** Written consent, a stated purpose, local storage of
   any images, a deletion path, and a privacy review. No images leave the device
   in the current design.
5. **An analysis plan.** Agreement statistics (bias and limits of agreement),
   not a single correlation, and a pre-declared acceptable error.
6. **Human limits.** Landmark palpation, soft-tissue compression, expression, and
   head pose all add error even with good equipment.

Until 1–5 exist, the app can report repeatability and sensitivity but not
anatomical accuracy.

## Phase 8 — Preserved features

Homepage, survey, six-stage scanner, voice coach, preparation countdown,
exercise engine, exercise player, results dashboard, and the Cloudflare worker
path are unchanged in behaviour. No production secret was touched. The AI
request schema is unchanged.

## Phase 9 — Tests and remaining work

Automated (`guided-scan-tests.mjs`, `scan-ui-tests.mjs`):

- a missing, null, `NaN`, or infinite landmark 334 makes only the brow deviation
  unavailable, while the other zones and proportions stay available;
- frame counters separate accepted, rejected, duplicate, and unstable frames;
- rejection reasons are counted per reason;
- the diagnostic report has no images and no raw landmarks and separates the
  six dimensions;
- between-session statistics (mean, median, SD, range, relative variation) and
  rejected-scan reasons;
- diagnostics are dev-gated and absent from the AI payload;
- browser build stays in sync and exposes the new functions.

Requires a physical camera and people, so it cannot be automated here:

- the five-scan protocol and its statistics;
- the camera condition matrix;
- classification stability near the thresholds;
- landmark completeness with glasses, fringe, beard, and occlusion;
- any comparison against a calibrated reference.

### Formulas to investigate with evidence

1. Confirm on the deployed MediaPipe model whether landmark 334 is consistently
   present; the brow zone is now `null` when it is not.
2. `nose` deviation uses a 2-point midline; test sensitivity to head roll.
3. `poseDeviation` uses `max(|Δyaw|, |Δroll|)`, so a roll-only change and a
   yaw-only change of the same size are treated equally.
4. `landmarkDeviation` is scaled by face width but not by face height; check
   behaviour with very close or very far captures.
5. The `1.65` / `1.2` boundaries are uncalibrated; measure how often real
   subjects fall within ±0.05 of them.

Change a formula only when the collected evidence shows it is necessary.
