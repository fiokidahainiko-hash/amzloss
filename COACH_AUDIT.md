# AI Wellness Coach — Audit and Implementation Notes

## Baseline at start of this phase

- Branch: `main`, HEAD `ddb85ff` (working tree clean before this phase).
- Backups taken before editing: `app.js.bak-20261210`, `exercise.html.bak-20261210`, `results.html.bak-20261210` (untracked, not committed).
- Nothing pushed or deployed.

## Audit findings in the existing code

1. `app.js` contained a `MOCK_ROUTINE` with invented exercises ("Jawline lift", "Eye tightener", "Lymphatic Drain") that were not part of any approved library and included unsupported claims.
2. The AI prompt asked the model to generate 0–100 facial zone scores and to invent exercises, so the model could return unknown exercises with no safety, evidence, or timing metadata.
3. The survey stored only four values (`mainGoal`, `biggestConcern`, `dailyTime`, `targetShape`). Most fields the coach needs (target area, intensity, weekly frequency, restrictions, exercise preference) were never collected.
4. `renderRoutine()` rendered only name / instructions / reps. There was no purpose, safety note, evidence classification, difficulty, breathing, or start control.
5. `exercise.html` was a click-through list with no timer, no pause/resume, no duration accounting, and no completion or feedback history. It read `debloatSelectedDay`, but nothing wrote that key, so the player could not be started from the app.
6. There was no deterministic fallback. When the Worker failed, every user received the same generic seven-day routine.
7. `results.html` had a second curation implementation with a fabricated `ROUTINES` table, fake score defaults (`85%`, `1.20`, `Oval`, fixed `90` zones), and an AI prompt that requested invented zone scores and exercise names.
8. No test harness existed for routine selection, safety filtering, or duration math.

## Implemented

### Exercise intelligence engine

`exercise-engine.mjs` / `exercise-engine.js`:

- Approved exercise library with id, name, category, target areas, purpose, evidence classification, difficulty, intensity, starting position, numbered steps, breathing, duration, repetitions, sets, rest, safety note, contraindications, easier modification, alternatives, review status, and source note.
- Profile normalization that understands both survey field names (`mainGoal`, `biggestConcern`, `dailyTime`, `targetAreas`, `preferredIntensity`, `weeklyFrequency`, `comfortRestrictions`, `exercisePreferences`) and generic names.
- Hard safety exclusion for jaw pain/clicking/locking/TMJ, neck pain/dizziness, recent procedures, and eye pain.
- Goal/target-area ranking plus preferred-intensity ranking.
- Deterministic time fitting: duration includes sets, rest, and a 15-second preparation block per exercise, and never exceeds the selected daily time. Very short plans prefer shorter exercises so two 45-second exercises can fit two minutes instead of padding.
- Weekly scheduling capped by the user's chosen frequency.
- Feedback adaptation: discomfort IDs are excluded; a requested focus area is added to targeting.
- `sanitizeRoutine()` maps AI output by approved library id, drops unknown ids, blocked exercises, and discomfort history, and re-attaches the library's own instructions and safety text.

### AI integration

- `app.js` prompt now receives the approved library, normalized profile, and exercise history, and is forbidden from inventing exercises, measurements, or cosmetic claims.
- AI output passes through `sanitizeRoutine()`. A plan with no approved exercises is rejected and replaced by the deterministic engine.
- The fixed-value `MOCK_ROUTINE` was removed. The catch path now builds a personalized fallback from the engine; if the engine is unavailable it shows an honest error instead of mock exercises.
- `results.html` inline curation was rewritten: fabricated `ROUTINES`, fake score defaults, and the zone-score AI prompt were removed. It now uses the engine fallback and sanitizer, and shows "Unavailable" when no validated scan exists.
- The static face-shape tile now starts at `--` instead of `Oval`.

### Survey

Added steps 5–9 to `survey.html`: target area, preferred intensity, weekly frequency, comfort restrictions, and exercise style. The existing generic `FormData` handler stores them automatically, and the engine reads them.

### Guided player

`exercise.html` now has:

- Start Routine, Pause/Resume, Complete Exercise, and Skip controls sized for touch.
- Elapsed timer computed from real timestamps (not tick counting), paused accurately, and auto-paused when the page is hidden.
- Per-exercise target time, difficulty, current instructions, numbered steps, breathing, safety, progress bar, and next-exercise preview.
- Progress persistence to `debloatPlayerProgress` with restore-if-same-day, so a refresh does not silently mark the routine complete.
- Completion saved to `debloatExerciseHistory` (sessions, last completion, day numbers, elapsed seconds, skips).
- Post-session feedback form (comfort, difficulty, offending exercise, focus change) saved to history. Discomfort adds the exercise to `discomfortExerciseIds`; pain shows stop-and-seek-guidance text.

### Results page

- Exercise cards now show purpose, numbered instructions, starting position, breathing, safety, duration, difficulty, evidence classification, and review status.
- A "Start this routine" button stores the selected day and opens `exercise.html`.
- Selected reason, safety notes, and evidence limitations are shown above each day.
- All AI-derived strings are HTML-escaped before insertion.

## Evidence and safety stance

- Every library entry is marked `awaiting qualified review`; none is presented as clinically validated.
- Evidence classes distinguish functional/relaxation support, limited evidence for cosmetic outcomes, and general self-care.
- No entry claims fat removal, bone change, permanent jawline change, or treatment of swelling or TMJ disorders.
- Jaw-discomfort profiles exclude jaw-targeted exercises; recent-procedure profiles exclude massage and jaw work; neck-discomfort profiles exclude neck work.
- Safety stop guidance is shown on every exercise.

## Blockers and limits

- Exercise content cannot move to `approved` until a qualified reviewer signs off. The library is explicitly marked as awaiting review.
- Verified visual demonstrations for hand-placement exercises do not exist, so no video or AI-generated demonstration was added. The player uses the existing zone diagram and text instructions only.
- The Groq → OpenRouter → Gemini chain lives in the Cloudflare Worker, not in the checked-in frontend. The frontend sends one validated request and preserves the provider order in the Worker. Verifying the live chain requires Worker access, which was not available and was not modified.
- Browser/device integration (real camera, live Worker responses, mobile playback) still requires manual verification.

## Tests

```sh
node --test tests.mjs
node --test coach-tests.mjs
```

`tests.mjs`: 12 scan-math and persistence tests.
`coach-tests.mjs`: 16 coach tests covering library metadata, profiles A–H, goal/target differences, intensity differences, time fit, weekly frequency, jaw/neck/procedure restrictions, feedback and goal change, missing answers, AI sanitization, and duration math.

All 28 deterministic tests pass. They demonstrate software consistency only, not clinical or real-world accuracy.
