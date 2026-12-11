# Debloat test plan and limitations

Run the deterministic suites with:

```sh
node --test tests.mjs
node --test guided-scan-tests.mjs
node --test coach-tests.mjs
```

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
- Reference measurements and human evaluation needed to calibrate face-shape boundaries, yaw scale, and determine facial-analysis accuracy.
