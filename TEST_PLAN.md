# Debloat test plan and limitations

Run the deterministic suites with:

```sh
node --test tests.mjs
node --test guided-scan-tests.mjs
node --test coach-tests.mjs
node --test voice-coach-tests.mjs
node --test scan-ui-tests.mjs
node --test results-ui-tests.mjs
node --test supabase-tests.mjs
```

`results-ui-tests.mjs` statically verifies the results-page report redesign: the
header title, subtitle, scan date and quality chips, removal of the old symmetry
bar and harmony markup, the circular SVG capture-quality ring and its animation,
the explicit "not beauty/attractiveness/medical" disclosure, the six required
metric cards with "Not available" defaults, the 3/2/1-column responsive grid,
the expandable glossary cards, and the renderer's use of real validated scan
data without invented values.

`voice-coach-tests.mjs` covers the pure voice-coach module with a fake speech
adapter: duration estimation, English-voice selection and fallback, unsupported
speech honesty, initialization success/failure, stage-change and replay
wording, high-priority preemption, cooldowns for repeated warnings, obsolete
instruction cancellation, capture-success ordering, stop blocking new speech,
priority draining, the briefing/countdown scripts, and browser-build sync.

`scan-ui-tests.mjs` statically verifies the scan page wiring: the preparation
overlay and controls, removal of the mute toggle, script load order
(`guided-scan.js` → `voice-coach.js` → `app.js`), preparation/replay/voice entry
points, removal of legacy toggle speech code, the scanning-phase gate around
`processScanFrame`, survey hand-off without discarding answers, voice
initialization before the camera stream, the service-worker cache bump, replay
using the current stage, cancel returning to the survey, and real
detection-derived warnings rather than timers.

`guided-scan-tests.mjs` covers the six-stage capture state machine: stage order,
landmark geometry, signed yaw (including the mirrored-preview direction trap),
transformation-matrix decomposition, unique decoded frames, stability gating,
multiple-face rejection, neutral-expression gating, left/right direction
confirmation, blink open→closed→reopen transitions (and wink rejection), smile
hold, unavailable blendshapes, stage skip and retry, frontal consistency
retries, expression/geometry separation, metric ratios, browser-build sync, and
the structured capture-stage schema.

`tests.mjs` covers coordinate normalization, invalid/missing landmarks, head-roll rejection, camera resolution and lighting thresholds, expression and decoded-frame gates, outlier rejection, MAD variability, raw ratio and deviation aggregation (no symmetry or zone scores), qualified face-shape uncertainty, raw pair deviations, jawline geometry, measurement-version rejection, and the minimum persisted scan completion fields.

`coach-tests.mjs` covers exercise-library metadata, profile handling, safety
exclusions, duration fitting, weekly scheduling, feedback adaptation, and AI
output sanitization.

These tests prove software and mathematical consistency only. They do not establish real-world facial-analysis accuracy or clinical validity.

Manual or integration testing remains required for:

- Actual camera permission, getUserMedia, MediaPipe model/WASM loading, playback metadata, and frame timing.
- Real lighting, blur, glare, glasses, occlusion, multiple faces, and human neutral-expression behaviour.
- Six-stage guidance on real people: front, left, right, blink, smile, final front; including wrong-direction recovery and stage retry.
- Camera mirroring and overlay alignment on front and rear-facing mobile cameras.
- Mobile Safari/Chrome and device-specific camera compatibility, including low-resolution and low-power devices.
- Results-page DOM rendering at mobile, tablet, and desktop breakpoints with valid, skipped, unavailable, and inconsistent captures.
- Cloudflare Worker provider failures and Groq -> OpenRouter -> Gemini fallback behavior.
- AI JSON validation and safe routine fallback against live Worker responses.
- Scan persistence and navigation in a real browser.
- Real browser speech synthesis: first-gesture audio unlock, `voiceschanged`,
  voice availability, countdown/briefing synchronization, stage announcements,
  live quality warnings, warning cooldowns, stage transitions, interruption,
  retry, duplicate-event prevention, page visibility, completion, and audio
  service failures on Android Chrome/Edge, iPhone Safari, desktop Chrome, Edge,
  and Firefox where supported.
- Reference measurements and human evaluation needed to calibrate face-shape boundaries, yaw scale, and determine facial-analysis accuracy.

## Voice coach and preparation limitations

- The app cannot override the device mute switch, system volume, or a missing
  speech service. If speech cannot start, the scan reports it and continues with
  synchronized on-screen captions instead of pretending audio works.
- The preparation countdown never cuts the briefing off: the scan waits for both
  the 15-second countdown and the full spoken briefing. If speech is slow the
  phase extends; the visible number may therefore reach zero and wait.
- Speech duration is estimated (words per minute plus sentence pauses) for
  captions-only pacing and safety timeouts only; it is never used to truncate a
  real utterance.
- Available voices, their quality, and `voiceschanged` timing vary by browser
  and OS. The coach prefers an English voice and falls back to the first
  available voice; it does not install or download voices.
- Web Speech is not guaranteed during background tabs. The coach pauses on
  hidden pages and re-announces the current stage when the page returns.

## Phase 1 — preparation screen, countdown, and always-on coach

`scan-ui-tests.mjs` additionally verifies the preparation screen appears on
entry, the exact subtitle and five rules, the in-overlay **Start Face Scan**
action, the preparation voice status and retry, the double-start guard, the
15-second minimum, that the final 3-2-1 waits for real utterance completion, that
camera/model failures hide the overlay so the error is visible, and that the
header never claims "Voice guidance ON" when speech is unavailable.

`voice-coach-tests.mjs` additionally verifies the exact briefing, stage,
quality, and completion copy, and that the generated browser build contains the
same strings.

### Manual device checklist (Phase 1)

Run every item on **Android Chrome**, **iPhone Safari**, **desktop Chrome**, and
**Microsoft Edge**. Automated tests do not prove real audio playback, camera
accuracy, or browser permission behaviour.

1. Complete the survey. Confirm `scan.html` shows the preparation screen
   immediately with the exact subtitle and five rules.
2. Tap **Start Face Scan**. Confirm a real spoken confirmation starts from the
   tap (not later), then camera permission is requested.
3. Confirm the preparation status updates while the camera and face model load,
   and that no stage capture begins during loading.
4. Allow the camera. Confirm the briefing starts only after the model is ready
   and a face is detected (or after the documented verification timeout).
5. Listen to the full briefing. Confirm every required sentence is heard in
   order and that the visible countdown never cuts it off.
6. Confirm the final **Three. Two. One. Let's begin!** finishes before the first
   stage instruction. Stage 1 must not begin on a partially spoken countdown.
7. Confirm the scan header shows **Voice guidance ON** only when speech actually
   worked, and stays on through all six stages.
8. Deny the microphone, or block speech, and repeat. Confirm an honest error
   appears, captions remain usable, a voice retry is offered, and the header does
   not falsely say voice is ON.
9. During the scan, trigger off-centre, too-far, too-dark, and fast-turn
   conditions. Confirm the matching spoken warning and caption, without several
   warnings talking over each other.
10. Confirm **Perfect! This position has been captured.** is heard only when the
    engine actually accepts a stage.
11. Use **Replay current instruction** and confirm it restarts the current stage
    line instead of stacking duplicates.
12. Background and foreground the app mid-scan. Confirm voice pauses and resumes
    without losing the current stage.
13. Complete the scan and confirm the exact completion line plays:
    "Excellent! Your facial captures are complete. We are now analyzing your
    measurements."
14. Deny camera access or disconnect the camera. Confirm the preparation overlay
    closes and the camera error plus retry action are visible.
15. Double-tap **Start Face Scan** quickly. Confirm only one camera/speech
    session starts.
16. Check the preparation and scanning layouts at phone, tablet, and desktop
    widths, including landscape, and confirm the live preview stays aligned after
    preparation.

## Phase 2 voice repair coverage

`voice-coach-tests.mjs` now also covers the real playback contract:

- Empty initial `getVoices()` still speaks immediately with the browser default
  voice instead of declaring voice unavailable.
- `voiceschanged` refines the voice list after the first utterance; the listener
  is removed once voices load.
- Success requires the browser's `onend` event; a request or `onstart` alone is
  not treated as success.
- The exact browser error reason is surfaced (`audio-busy`, `canceled`, etc.),
  and cancellation is distinguished from missing Web Speech support.
- A failed playback test can recover on retry without recreating the coach, and
  a paused engine is resumed before each attempt.
- An interrupted utterance does not permanently disable the coach.
- Duplicate instructions are suppressed while active, and stage changes drop
  queued instructions from the previous stage.
- `guided-scan.js` then `voice-coach.js` load in one shared classic-script
  context and both expose their globals, proving the helper-name collision is
  fixed.

`scan-ui-tests.mjs` now also verifies the browser wiring: honest failure
messages, retry never permanently disabled, overlapping retry prevention,
paused-engine resume, `onstart` forwarding, localhost/`?voiceDebug=1` gating of
the diagnostic, and IIFE isolation of both browser builds.

## Development voice diagnostic

The diagnostic is only exposed on `localhost`/`127.0.0.1`/`[::1]` or when the page
is opened with `?voiceDebug=1`. In the browser console run:

```js
await DebloatVoiceDiagnostics({ speak: true })
```

It reports Web Speech availability, utterance support, engine paused state,
voice count and selected voice/language, plus the last attempt's request, start,
completion, cancellation, error, and timing. It performs a real utterance test;
it does not claim success from a mocked function call.




## Phase 2 facial measurement coverage

The measurement pipeline now separates raw geometry, repeatability, and
descriptive tendencies. Automated coverage in `guided-scan-tests.mjs`,
`tests.mjs`, and `results-ui-tests.mjs` verifies:

- Identical landmark input produces byte-identical metric output.
- Small deterministic landmark noise does not change the reported shape
  tendency or confidence.
- Missing landmarks, short arrays, and non-finite coordinates return
  `null`/unavailable instead of a default category.
- The same aspect ratio at 1280x720 and 640x360 produces identical ratios.
- Horizontal distances are scaled by the real camera aspect ratio.
- The first and last frontal captures are compared for repeatability; identical
  captures are `repeatable`, small shifts are `moderate`, larger shifts are
  `variable`, and a missing capture is `unavailable`.
- Head rotation is reflected in `poseDeviation` and is never averaged into
  frontal geometry.
- Side, blink, and smile captures never change frontal measurements.
- Only frontal captures are aggregated; side observations are flagged
  `usableForFrontalGeometry: false`.
- Face-shape tendencies require both frontal captures to agree; disagreement
  returns `Intermediate / not reliably classifiable` with `none` confidence.
- No `symmetryScore`, `asymmetryScore`, `zoneScores`, or `zoneAnalysis` field is
  produced or rendered.
- The Results renderer rejects scans whose `measurementVersion` is not `3.1.0`.
- The browser build `guided-scan.js` stays in sync with `guided-scan.mjs` and
  exposes `calculateSessionMetrics`, `repeatabilityFromCaptures`, and
  `MEASUREMENT_VERSION`.

### Real-device validation still required

Synthetic fixtures prove determinism and plumbing, not real-world accuracy.
Still required on physical devices:

1. Ten repeat scans of the same person in the same lighting; confirm the
   tendency label stays the same or explicitly reports intermediate, and that
   repeatability is not systematically `variable`.
2. Front camera at 640x480, 1280x720, and 1920x1080; confirm aspect handling and
   that metric values change only within expected landmark noise.
3. Portrait and landscape phone orientations; confirm the preview and captured
   landmark coordinates stay aligned.
4. Dim, side-lit, and backlit rooms; confirm capture quality rejects or warns
   rather than producing confident measurements.
5. Glasses, fringe, beard, and partial occlusion; confirm missing landmarks
   surface as unavailable rather than a default face shape.
6. Deliberate small head yaw (5-10 degrees) and roll; confirm pose deviation
   rises and repeatability downgrades.
7. Smile and blink stages; confirm neutral geometry is unchanged.
8. Compare against manually measured reference ratios for a small consenting
   sample before making any accuracy claim. Do not claim validated face-shape
   categories from these tests alone.

## Phase 2.1 — measurement diagnostics and validation

`guided-scan-tests.mjs` additionally verifies:

- Accepted, rejected, duplicate, and unstable frames are counted separately,
  with rejection reasons counted by name.
- `finalizeScanSession` carries those counts without folding them into a score.
- `buildMeasurementDiagnostic` reports camera, viewport, per-stage pose,
  tracking stability, image quality, landmark completeness, proportions,
  tendency, and within-session agreement.
- The diagnostic JSON contains no image, video, or raw landmark coordinates.
- `compareScanSessions` returns mean, median, population standard deviation,
  range, and relative variation, plus every rejected scan and its reason.
- A unanimous tendency label is recorded as agreement only, never as accuracy.

`scan-ui-tests.mjs` additionally verifies the diagnostic is gated behind
`?measureDebug=1` or localhost, is stored only in local storage, offers a JSON
export, and is absent from the AI request payload.

### Five-scan protocol (manual)

Run five separate scans with the same camera, lighting, distance, head position,
and neutral expression. Open the scan page on localhost or with
`?measureDebug=1`, then use:

```js
DebloatMeasurementDiagnostics.compare()
DebloatMeasurementDiagnostics.export()
```

Record mean, median, standard deviation, range, relative variation, tendency
counts, and every rejected scan with its reason. A matching label is not proof
of accuracy. The full protocol, camera condition matrix, and reference-validation
requirements are in `MEASUREMENT_VALIDATION_PHASE_2_1.md`.

### Still requires hardware and people

- The five-scan protocol and its statistics.
- Bright, dim, side-lit, closer, farther, rotated, alternate-resolution, and
  alternate-viewport conditions (A–H in the protocol document).
- Classification stability near the `1.65` and `1.2` boundaries.
- Landmark completeness with glasses, fringe, beard, and occlusion.
- Any comparison against a calibrated, independently measured reference.

## Supabase account and scan-history suite

`supabase-tests.mjs` runs against an in-memory fake Supabase client and the real
`scan-store.mjs`. It covers:

- Unauthenticated saves refused; failed/expired sessions treated as signed out.
- Valid, low-confidence, and incomplete scans stored as separate rows.
- Measurement/scanner/algorithm versions, survey snapshot, capture quality,
  frame counts, repeatability, classification confidence, diagnostics, and the
  original result snapshot.
- Missing measurements preserved as null, never zero.
- Raw landmarks, transformation matrices, images, and internal save state
  stripped before storage.
- Duplicate retries resolve the existing row instead of inserting another.
- Failed saves queued with a stable `clientScanId` and owner, no duplicates.
- Pending sync uploads only the current user's entries.
- Sign-out isolation, failed history reads, individual load/delete, and
  cross-account delete refusal.
- History totals/latest/versions, full and individual export shape, local import
  analysis and dedup, stored-snapshot comparison, and self-service deletion.
- Static checks of the migration (RLS, policies, grants, unique constraint,
  SECURITY DEFINER deletion), the SQL isolation test, config placeholders, a
  single shared client, page script order, honest save states, auth gating,
  removal of the fake homepage handlers, and the service-worker cache list.

These tests prove the client/store logic and static wiring. They do not prove
database RLS; run `supabase/tests/rls_isolation.sql` against a real Supabase
project as described in `SUPABASE_SETUP.md`.

### Manual Supabase checks (after credentials are configured)

1. Create account A, verify email, sign in, and confirm the dashboard loads.
2. Complete a scan as A; confirm the results chip says **Saved to your account**
   only after the row appears, and that the row is present in the account page.
3. Sign out, sign in as account B, and confirm B's history is empty and A's scan
   is not readable through the UI or the API.
4. Disable the network during a save; confirm **Pending sync — retry**, then
   reconnect and retry; confirm exactly one row exists.
5. Export all scans, import a local scan, delete one scan, then delete account A
   and confirm its rows are gone from the table.
6. Run the SQL isolation test and confirm it raises no exception.
