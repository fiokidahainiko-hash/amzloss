# Debloat test plan and limitations

Run the deterministic mathematical suite with:

```sh
node --test tests.mjs
```

The suite covers coordinate normalization, invalid/missing landmarks, head-roll rejection, camera resolution and lighting thresholds, expression and decoded-frame gates, outlier rejection, MAD variability, aggregate measurements, qualified face-shape uncertainty, symmetry pairs, jawline geometry, and the minimum persisted scan completion fields.

These tests prove software and mathematical consistency only. They do not establish real-world facial-analysis accuracy or clinical validity.

Manual or integration testing remains required for:

- Actual camera permission, getUserMedia, MediaPipe model loading, playback metadata, and frame timing.
- Real lighting, blur, glare, glasses, occlusion, multiple faces, and human neutral-expression behaviour.
- Mobile Safari/Chrome and device-specific camera compatibility.
- Results-page DOM rendering at mobile, tablet, and desktop breakpoints.
- Cloudflare Worker provider failures and Groq -> OpenRouter -> Gemini fallback behavior.
- AI JSON validation and safe routine fallback against live Worker responses.
- Scan persistence and navigation in a real browser.
- Reference measurements and human evaluation needed to calibrate face-shape boundaries and determine facial-analysis accuracy.
