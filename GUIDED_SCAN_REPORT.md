# Guided Multi-Pose Facial Capture — Audit and Implementation Report

## Baseline

- Branch `main`, HEAD `d5d5f6d` before this phase.
- Backups created before editing: `app.js.bak-20261211`, `scan.html.bak-20261211`, `style-v2.css.bak-20261211`, `style.css.bak-20261211`, `results.html.bak-20261211`.
- Nothing pushed or deployed. Cloudflare Worker and production secrets were not touched.
- Existing architecture kept: Vanilla HTML/CSS/JS, MediaPipe Tasks Vision, localStorage, Service Worker, GitHub Pages, and the Worker-based AI coach.

## Confirmed root causes of the unreliable scanner

1. **The capture advanced on frame counts, not on the requested action.**
   The old loop changed `livenessState` from 0 to 1 after `stateFrames > 10`, regardless of the user's expression. Later states could also be reached through a coarse nose/cheek comparison. Users experienced this as “the scan moves on by itself” or “the scan never accepts me”.

2. **The preview and overlay were mirrored differently.**
   `.scan-lens #camera-video` had no transform while `#face-overlay` used `transform: scaleX(-1)`. Detection itself still worked on raw pixels, but the drawn face circle landed on the opposite side of the face, making positioning guidance visually wrong and confusing left/right instructions.

3. **Multi-face detection was impossible by configuration.**
   `numFaces: 1` meant the model could never report a second face, so a second person in frame could not be detected or rejected.

4. **No expression or 3D pose outputs were requested.**
   `outputFaceBlendshapes` and `outputFacialTransformationMatrixes` were not enabled, so blink/smile and matrix-based pose validation were unavailable.

5. **Readiness was incomplete.**
   Camera start waited for `loadedmetadata` but not for a decodable frame or a timed `canplay`; there was no timeout, no explicit `play()` failure handling, and `videoWidth`/`videoHeight` were only checked against a hard 640×480 warning.

6. **Frames were processed aggressively and inconsistently.**
   The loop called `detectForVideo` on nearly every animation frame with `performance.now()`, and only the final neutral stage checked `video.currentTime` for duplicates. This wasted CPU and could repeatedly process the same decoded frame.

7. **Quality limits were stricter than necessary for ordinary phones.**
   Face width had to be ≥ 0.30, horizontal centring ±0.15, and roll ≤ 0.14 rad. Combined with the visual mirror mismatch, this produced frequent “move closer / centre your face” states even when the user was positioned sensibly.

8. **Errors were generic and had no recovery path.**
   Permission denial, a busy camera, a missing model, and a disconnected track all ended in “AI Error: …” with no retry button and no resource cleanup.

9. **Metrics were misleading.**
   `jawlineRatio` was `distance(234,454) / distance(33,263)` (cheek width over eye width), mislabelled as a jawline ratio. `jawlineScore` was the arbitrary expression `jawlineRatio / 1.35 * 100`. Face shape was chosen by per-frame majority voting. None of these were calibrated measurements.

10. **No structured multi-pose session existed.**
    Only a flat `metricsBuffer` from one frontal flow was stored. There was no separate left/right, blink, smile, or final-front capture record.

## What was implemented

### New deterministic engine

`guided-scan.mjs` (source) and `guided-scan.js` (generated browser build, exposed as `window.DebloatGuidedScan`):

- Six-stage state machine: `frontInitial → left → right → blink → smile → frontFinal → complete`.
- Per-stage gating on face count, face scale, centring, brightness, clipped highlights, roll, yaw, pitch (when a matrix exists), expression neutrality, stability, and unique frames.
- Signed yaw derived from landmark geometry: **positive means the subject turned to their left**. The sign is confirmed by tests, not by the mirrored preview or by the instruction text.
- Left/right stages reject the wrong direction and reject insufficient or excessive rotation with specific guidance.
- Blink tracker requires open → closed (at least two frames) → reopen, and rejects a one-eyed wink.
- Smile tracker requires a sustained change over a measured baseline and tolerates an immediate smile.
- Expression captures store expression data only; they never enter the neutral geometry buffer.
- Frontal stability uses median-absolute-deviation checks on yaw, roll, and face width.
- Final front capture is compared with the initial front capture (landmark deviation, pose deviation, jaw/cheek ratio deviation). One automatic retry is allowed; a second mismatch is accepted with `consistent: false` and lower confidence rather than silently averaged.
- `skipCurrentStage()` records `skipped`; missing blendshapes record `unavailable`. Neither is treated as passed.
- `finalizeScanSession()` returns the structured `captureStages` and `validation` schema.
- `calculateFacialMetrics()` produces raw geometric ratios and left-right landmark deviations. It does not produce `jawlineScore`, `symmetryScore`, `zoneScores`, or a definitive face-shape category. See "Phase 2 facial measurement rewrite" below for the current schema.

### Camera and MediaPipe pipeline (`app.js`)

- Explicit states: permission request → stream attached → metadata/decodable frame → `play()` → video dimensions → model download → model ready → detection loop.
- `getUserMedia` prefers 1280×720 at 30 fps and retries with defaults if constraints are rejected.
- 12-second readiness timeout and clear mapping for `NotAllowedError`, `NotFoundError`, `NotSupportedError`, `NotReadableError`, `SecurityError`, and `OverconstrainedError`.
- MediaPipe uses `runningMode: "VIDEO"`, `numFaces: 2` (detect and reject more than one face), `outputFaceBlendshapes: true`, and `outputFacialTransformationMatrixes: true`.
- GPU delegate is attempted first with a CPU fallback.
- Detection is throttled to about 30 fps and skips duplicate `video.currentTime` frames.
- The video and overlay are now both mirrored, and the overlay maps landmarks through the same `object-fit: cover` geometry as the video, so the face ring and key points align with the preview.
- Brightness and clipped-highlight fraction are sampled from a small local canvas every 500 ms.
- Camera tracks are stopped, the model is closed, and animation frames are cancelled on completion, fatal error, page hide, and retry.
- A camera track `ended` event is handled as a disconnect.
- Retry controls: global “Try the camera again”, per-stage “Retry this step”, and accessible “Skip this step” for side views and expression checks.

### Interface (`scan.html`, `style-v2.css`)

- Six-stage progress strip: FRONT → LEFT → RIGHT → BLINK → SMILE → FINAL, with current, complete, and skipped states.
- Large live instruction, recording counter, positioning feedback, dashed face oval, key-point overlay, and capture flash.
- Step label and optional voice instructions (off by default, using `speechSynthesis`).
- Mobile layouts and reduced-motion handling.
- Honest status text when a stage is unavailable or the capture is incomplete.

### Results pipeline (`results.html`, `app.js`)

- Only `frontInitial` + `frontFinal` neutral landmarks feed static geometry; side views and expressions are stored separately.
- Face shape is classified once from the merged neutral geometry.
- `jawlineScore` was removed. The results page now shows only values computed from a validated scan:
  - Jaw-to-Cheek Ratio (`jawToCheekRatio`)
  - Jaw / Lower Face ratio (`jawToLowerFaceRatio`)
  - raw left-right landmark deviations as a fraction of cheek width (not zone scores)
  - a heuristic length tendency, or an explicit inconclusive result when the captures disagree
  - initial-vs-final frontal repeatability (`Repeatable`, `Moderately repeatable`, `Variable`, or `Not available`)
- `validationStatus` is `valid` only when neutral frontal captures exist and metrics were computed. Otherwise it is `incomplete` and the results page shows `Unavailable`.
- `captureStages`, `validation`, quality, limitations, and stage statuses are stored in `scanResults`.
- Blink and smile are explicitly described as interaction checks, not secure biometric liveness.
- The AI coach still receives only a validated summary, never raw landmarks or images.

### PWA

- `sw.js` cache bumped to `debloat-v3` and includes `guided-scan.js`.

## MediaPipe capabilities enabled

```js
{
  runningMode: "VIDEO",
  numFaces: 2, // detect a second face so it can be rejected
  outputFaceBlendshapes: true,
  outputFacialTransformationMatrixes: true
}
```

The 4×4 transformation matrix is stored per landmark stage and decomposed as a
cross-check. Landmark-derived yaw remains authoritative because the matrix
handedness can vary between providers; the engine reports agreement instead of
silently trusting a sign.

## Tests

```sh
node --test guided-scan-tests.mjs   # 27 passed
node --test tests.mjs               # 12 passed
node --test coach-tests.mjs         # 16 passed
```

Guided-scan coverage includes: stage order, geometry, signed yaw, matrix
decomposition, unique-frame handling, no time-based advancement, multiple-face
rejection, neutral-expression gating, left/right direction confirmation,
opposite side captures, blink transition and wink rejection, smile hold,
unavailable blendshapes, skip, retry, frontal consistency and retry, schema
shape, expression/geometry separation, metric ratios, aspect correction,
heuristic face-shape tendencies (including explicit inconclusive results), and browser-build sync. The later measurement rewrite is covered separately below.

All checks also passed:

- `node --check app.js`
- `node --check guided-scan.js`
- `node --check guided-scan.mjs`
- `node --check sw.js`
- inline scripts in `results.html` and `exercise.html`
- HTML tag/ID consistency for `scan.html`, `results.html`, `exercise.html`, `survey.html`

## Files changed

- `app.js` — new camera lifecycle, detection loop, overlay mapping, stage UI wiring, honest metrics integration.
- `guided-scan.mjs` — new deterministic state machine, pose, expressions, aggregation, metrics.
- `guided-scan.js` — generated browser build.
- `guided-scan-tests.mjs` — new automated suite.
- `scan.html` — six-stage progress UI, guidance, retry/skip, audio toggle, error retry.
- `style-v2.css` — mirror alignment fix and guided-capture styles.
- `results.html` — jaw labels, metric wording, no fabricated values.
- `sw.js` — cache version and `guided-scan.js`.
- `TEST_PLAN.md` — expanded coverage and manual checklist.
- `GUIDED_SCAN_REPORT.md` — this report.

Backups (untracked, not committed): `*.bak-20261211`.

## Remaining limitations

- **No physical calibration.** A webcam cannot produce centimetres or a
  calibrated 3D reconstruction. All outputs are relative geometric ratios.
- **Yaw scale is empirical.** The `noseOffset × 60` mapping is a guidance
  signal calibrated to a comfortable turn band, not a goniometer. It should be
  tuned against real devices before making angle claims.
- **Face-shape thresholds are uncalibrated heuristics.** There is no validated
  population reference set. The engine reports a broad length tendency
  (`longer` at length/cheek ≥ 1.65, `shorter` at ≤ 1.2) or
  `Intermediate / not reliably classifiable`. It must not be presented as a
  clinical, aesthetic, or definitive face-shape category.
- **Matrix handedness varies.** The matrix is stored and cross-checked, but
  landmark geometry drives left/right decisions.
- **Blink/smile are not liveness.** A recorded blink or smile proves the user
  followed an instruction, not identity.
- **Real-device verification is still required.** Front/rear camera mirroring,
  low-end Android performance, iOS playback, lighting extremes, glasses,
  occlusion, and multi-person scenes must be tested on hardware.
- **The Cloudflare Worker was not modified.** Groq → OpenRouter → Gemini
  fallback behavior and live AI responses could not be verified here.
- **No verified exercise demonstrations exist.** The coach still uses text and
  the zone diagram, and exercise content remains `awaiting qualified review`.

## Manual test checklist (Phase 17)

1. Grant camera permission; verify the preview appears and the model status clears.
2. Deny permission; verify the message and “Try again” button.
3. Use a device with no camera; verify the QR fallback.
4. Block the model CDN; verify a clear model error and retry.
5. Front stage: verify no advance while the face is off-centre, too small, too dark, rolled, or smiling.
6. Front stage: verify unique frames accumulate only while stable, then one capture flash.
7. Left stage: turn the wrong way; verify it asks for the correct side.
8. Left and right stages: verify both store opposite yaw and separate landmark sets.
9. Blink: verify a single closed frame does not pass, a wink does not pass, and a normal blink does.
10. Smile: verify a brief twitch does not pass and a held smile does.
11. Remove blendshape support (or use a browser without them); verify `unavailable`, not a false pass.
12. Skip a side view or expression; verify `skipped` is stored and the final scan is honest.
13. Retry a stage; verify earlier captures remain.
14. Return to the final front with a deliberately shifted position; verify one retry and reduced confidence if it still differs.
15. Complete a full scan; verify results show only computed values and `Unavailable` where data is missing.
16. Repeat under similar lighting; compare outputs and note variation.
17. Test on Android Chrome, iOS Safari, a laptop webcam, and a low-resolution camera.
18. Rotate the phone and background the app; verify the loop recovers or fails with a retry path.

## Voice coach and preparation countdown (follow-up)

The guided scan now runs as: survey -> saved answers -> camera/model ready ->
face verification -> 15-second preparation countdown -> spoken briefing ->
3-2-1 countdown -> six-stage capture -> analysis -> results.

- A dedicated, pure `voice-coach.mjs` (browser build `voice-coach.js` exposing
  `window.DebloatVoiceCoach`) owns the speech queue, priority (HIGH warnings vs
  NORMAL guidance), per-warning cooldowns, de-duplication, stage cancellation,
  voice selection, duration estimates, and the briefing/countdown scripts. The
  browser `speechSynthesis` adapter lives in `app.js`.
- Voice is initialised from the "Start Face Scan" click, before the camera
  request, because browsers require a user gesture to unlock audio. A short
  confirmation is spoken and its end/error is observed; failures show an honest
  error with a retry button and captions-only guidance.
- The capture state machine (`processScanFrame`) is gated behind
  `runtime.phase === "scanning"`. It cannot start until the briefing and
  countdown finish. The briefing and the visible countdown both complete; a
  longer briefing extends preparation instead of being cut off.
- Spoken warnings are driven by real detection results: engine reason codes,
  tracking loss, blur (sharpness proxy), and over-fast head movement. Capture
  success is only announced on a validated `stageCaptured` outcome.
- On-screen text stays synchronized with speech, and a replay button replays the
  current stage instruction. There is intentionally no mute toggle.

Remaining device limitations are documented in `TEST_PLAN.md`.

## Phase 1 implementation — preparation UX and always-on voice

### Root causes found in the existing implementation

1. The preparation overlay was only opened *after* camera, model, and face
   verification, so entering `scan.html` showed no preparation screen.
2. The overlay had only three tips and no required subtitle, five-rule layout, or
   in-overlay start action.
3. The briefing and several stage/quality/completion lines were paraphrased
   rather than the required copy.
4. The final 3-2-1 used `Promise.race` with hard timeouts, so slow speech could be
   cut off mid-word.
5. The scan header set "Voice coach active" unconditionally, even when
   `voiceReady` was false.
6. A camera/model failure left the overlay covering the error, there was no
   preparation-level voice retry, and rapid taps could start two sessions.

### Changes

- `scan.html` — preparation screen now contains the exact subtitle, the five
  required rules (lighting, camera stability, head position, face position,
  follow instructions), the countdown ring, a preparation voice status and retry,
  and the **Start Face Scan** action. The scan header shows **Voice guidance ON**
  and the replay control reads **Replay current instruction**.
- `app.js` — the preparation intro opens immediately on entry; the overlay has
  `intro` / `loading` / `counting` modes; camera/model progress is mirrored into
  the overlay; voice state is reported honestly; a single start guard prevents
  duplicate sessions; the final 3-2-1 awaits real utterance completion plus a
  minimum visual beat; completion uses the exact required sentence; failures
  close the overlay so the camera error and retry are visible.
- `voice-coach.mjs` / `voice-coach.js` — exact briefing, stage, quality, and
  completion copy; `COMPLETION_MESSAGE` exposed to the app; browser build kept in
  sync.
- `guided-scan.mjs` / `guided-scan.js` — the right and blink stage lines and the
  too-dark instruction now match the required copy.
- `style-v2.css` — preparation rules, subtitle, voice status/error, countdown
  panel, mode transitions, and responsive styles.
- `sw.js` — cache bumped to `debloat-v6` so the updated voice build is fetched.
- `scan-ui-tests.mjs`, `voice-coach-tests.mjs` — new preparation, honesty,
  countdown, copy, and sync coverage.
- `guided-scan-tests.mjs` — asserts the engine's stage instructions match the
  required spoken copy.
- `TEST_PLAN.md` — Phase 1 automated coverage and four-device manual checklist.

### Backups

Created before editing (untracked): `*.bak-20261212-phase1` for `app.js`,
`scan.html`, `voice-coach.mjs`, `voice-coach.js`, `guided-scan.mjs`,
`guided-scan.js`, `style-v2.css`, `scan-ui-tests.mjs`, `voice-coach-tests.mjs`,
`guided-scan-tests.mjs`, `sw.js`, `TEST_PLAN.md`, and `GUIDED_SCAN_REPORT.md`.

### Test result

All six deterministic suites pass: 103 tests, 0 failures. This is static and
unit coverage only; it does not prove real audio playback, camera accuracy, or
permission behaviour on hardware.

### Remaining browser limitations

- The page cannot override the device mute switch, system volume, or a missing
  speech service.
- Voice availability, voice quality, and `voiceschanged` timing vary by browser
  and OS.
- iOS Safari requires the speech unlock to happen inside the user gesture; the
  Start Face Scan tap is used for that, but a browser may still refuse speech.
- When speech is unavailable the scan continues with synchronized captions and
  an honest "Voice unavailable" state, never a false "Voice guidance ON".

## Phase 2 — Proven voice initialization failure and repair

### Root cause (reproduced, not inferred)

The preparation screen reported "VOICE UNAVAILABLE" because
`window.DebloatVoiceCoach` never existed. Both browser builds are classic
scripts loaded into the same global scope:

```
<script src="guided-scan.js"></script>
<script src="voice-coach.js"></script>
<script src="app.js"></script>
```

`guided-scan.js` declared top-level `const clamp` and `const finite`.
`voice-coach.js` declared the same names again. The second script therefore
threw before it could assign `window.DebloatVoiceCoach`:

```
SyntaxError: Identifier 'finite' has already been declared
```

This was reproduced with Node's `vm` module by running both files in one shared
context. `guided-scan.js` exported `DebloatGuidedScan`; `voice-coach.js` failed
with that exact `SyntaxError`.

The old message "Spoken guidance is not available in this browser" was therefore
misleading: the browser did expose Web Speech; the coach module had crashed
during parsing. The retry button appeared greyed out because of low-contrast
`.secondary-button` styling on the dark overlay, and no code path ever restored
it after that unrecoverable load failure.

### Fixes

- Wrapped both generated browser builds in `(function () { "use strict"; ... })();`
  so their helpers cannot collide. This fixes the cause for the whole file, not
  just the two duplicated helper names.
- `voice-coach.mjs` / `voice-coach.js`:
  - `testPlayback()` performs a genuine utterance and returns
    `{ ok, reason, diagnostics }`.
  - Success requires the browser's `onend` event. `speak()` being called is not
    success.
  - Tracks request, `onstart`, `onend`, `onerror`, cancellation, and a generous
    safety timeout. The timeout reports but never cancels active speech.
  - An empty initial voice list is valid and speaks with the browser default
    voice; preferred English voices are refined in the background through
    `voiceschanged`.
  - `speakBlocking()` only calls `cancel()` when something is actually active or
    queued, avoiding the browser dropping the first utterance.
  - `cancelCurrent()` marks an interrupted blocking attempt as cancelled instead
    of treating it as unsupported speech.
  - `resume()` resumes the browser speech engine; `getDiagnostics()` exposes
    voice count, selected voice/language, pause state, and the last attempt.
- `app.js`:
  - The browser speech adapter forwards `onstart`, tracks the active utterance,
    resumes a paused synthesis engine, and handles both `addEventListener` and
    legacy `onvoiceschanged`.
  - `ensureVoiceReady()` runs inside the Start Face Scan click before the camera
    request, so the user gesture unlocks audio. It disables retry only during the
    attempt and re-enables it in `finally`.
  - `retryVoiceGuidance()` resumes the engine, rechecks support, refreshes voices,
    reruns the real playback test, and re-enables retry in `finally`. Overlapping
    retries are blocked by the shared `voiceInitializing` promise.
  - `voiceFailureMessage()` reports the actual reason (`unsupported`,
    `start-timeout`, `completion-timeout`, `stopped`, or the browser error).
  - The development-only `DebloatVoiceDiagnostics({ speak: true })` helper is
    gated behind localhost or `?voiceDebug=1`.
- `style-v2.css`: retry buttons are visibly enabled on the dark overlay and show
  a progress-only disabled state during an attempt.
- `scan.html`: stylesheet cache key bumped to `voice-coach-3`.
- `sw.js`: cache bumped to `debloat-v7`.

### Automated result

All six deterministic suites pass: 110 tests, 0 failures, plus `node --check` on
`app.js`, `voice-coach.js`, and `guided-scan.js`. The new coverage includes the
shared-scope regression, empty initial voice lists, `voiceschanged`, default
voice fallback, real start/completion tracking, exact speech errors,
retry recovery, interrupted-speech recovery, duplicate suppression, stage-change
cancellation, paused-engine resume, and retry/diagnostic UI wiring.

### Manual device tests still required

- Edge and Chrome on Windows: confirm the preparation briefing and all six stage
  instructions are audible through the selected output device.
- Android Chrome and iPhone Safari: confirm speech starts from the Start Face Scan
  tap, survives camera permission, and resumes after backgrounding.
- Muted device, zero volume, and missing OS speech data: confirm the honest error
  text, visible captions, and a usable Retry that can succeed after fixing audio.
- Bluetooth/headset changes mid-session and browser interruptions: confirm the
  coach resumes and does not replay an outdated stage instruction.

## Phase 2 facial measurement rewrite

The earlier implementation still described left-right differences as symmetry
indices and assigned a single face-shape label. That output was not a validated
measurement. The measurement schema is now `MEASUREMENT_VERSION = "3.1.0"`.
Older saved scans are rejected by the results renderer instead of being shown
as if they used the new formulas.

### What changed

- **Only calculated values are shown.** Missing landmarks, a missing frontal
  capture, or an unsupported measurement version render as `Not available`. No
  fallback percentages, default face shapes, or invented scores are written.
- **Zone scores are gone.** `symmetryScore`, `asymmetryScore`, `zoneScores`, and
  `zoneAnalysis` are not produced or sent to the AI coach. Eyes, nose, mouth,
  jaw, brows, and cheeks are stored as raw left-right landmark differences,
  each as a fraction of cheek width (`asymmetry.zones`, plus `zonePercent` for
  display). Smaller means the paired landmarks were more level in that capture.
  They are not quality or attractiveness scores.
- **Repeatability replaces the six-zone consistency average.**
  `repeatabilityFromCaptures()` compares only the initial and final frontal
  captures: median landmark deviation scaled by face width, pose deviation in
  degrees (yaw and roll), and jaw-to-cheek ratio deviation. The worst ratio of
  those deviations to their thresholds sets the level:
  - `severity ≤ 1` → Repeatable
  - `severity ≤ 1.5` → Moderately repeatable
  - otherwise → Variable
  - a missing capture → Not available
  Side, blink, and smile captures are excluded from frontal geometry because
  their coordinates are in different poses.
- **Face shape is a tendency, not a category.** Thresholds are longer
  (`length / cheek width ≥ 1.65`), shorter (`≤ 1.2`), and a descriptive width
  pattern when the upper-face and jaw widths differ by at least `0.10` of cheek
  width. Intermediate proportions are labelled
  `Intermediate / not reliably classifiable` with `none` confidence. A session
  label is shown only when both frontal captures agree; disagreement is
  inconclusive.
- **The AI prompt receives the validated measurement summary only.** It no longer
  includes a `zoneAnalysis` example or asks the model to invent scores.

### What this does not claim

These ratios are 2D landmark proportions, not centimetres. Repeatability
estimates whether the same session produced matching frontal captures. It is
not scientific accuracy, and the tendency labels are not a validated face-shape
taxonomy. Real-device checks still required before any accuracy claim are listed
in `TEST_PLAN.md` under "Real-device validation still required".

### Phase 2.1 — diagnostics and validation

A development-only diagnostic layer now records, per scan, the frame acceptance
and rejection counts with reasons, camera and viewport dimensions, per-stage
pose and tracking stability, image quality, landmark completeness, initial and
final proportions, tendency, confidence, and within-session agreement. It
contains no images, video, or raw landmarks, stays in local storage, is gated
behind `?measureDebug=1` or localhost, and is never sent to the AI provider.
`compareScanSessions` adds separate between-session statistics; it is not the
same as the within-session first-to-final comparison shown as frontal
repeatability. No formula or threshold changed. The audit, five-scan protocol,
camera condition matrix, and reference-validation requirements are in
`MEASUREMENT_VALIDATION_PHASE_2_1.md`.

### Automated result

All six deterministic suites pass: 136 tests, 0 failures
(`tests.mjs`, `guided-scan-tests.mjs`, `coach-tests.mjs`,
`voice-coach-tests.mjs`, `scan-ui-tests.mjs`, `results-ui-tests.mjs`). This
proves the formulas and the UI wiring are consistent. It does not prove
real-world facial-measurement accuracy.


