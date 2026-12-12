# Debloat test plan and limitations

Run the deterministic suites with:

```sh
node --test tests.mjs
node --test guided-scan-tests.mjs
node --test coach-tests.mjs
node --test voice-coach-tests.mjs
node --test scan-ui-tests.mjs
node --test results-ui-tests.mjs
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

`tests.mjs` covers coordinate normalization, invalid/missing landmarks, head-roll rejection, camera resolution and lighting thresholds, expression and decoded-frame gates, outlier rejection, MAD variability, aggregate measurements, qualified face-shape uncertainty, symmetry pairs, jawline geometry, and the minimum persisted scan completion fields.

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

