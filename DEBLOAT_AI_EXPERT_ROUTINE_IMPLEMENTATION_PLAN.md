# Debloat — AI Expert Knowledge Library & Personalized Routine System

**Stage 1 implementation plan (inspection and planning only)**

**Stage 1.1 addendum (research completion and decision preparation) — appended 2026-12-14**

| Field | Value |
| --- | --- |
| Document | `DEBLOAT_AI_EXPERT_ROUTINE_IMPLEMENTATION_PLAN.md` |
| Date | 2026-12-14 |
| Repository | `C:\Users\DELL\amzloss` |
| Branch / HEAD at inspection | `main` / `773201d Add Debloat PWA installation experience` |
| Working tree at inspection | clean |
| Measurement engine | `3.1.0` |
| Scan schema | `1.0.0` |
| Status | **Planning only. No files, tables, migrations, prompts, formulas, or data were changed.** |
| Stage 1.1 status | Research addendum only. Sections 17–20 appended. No application code, schema, Worker setting, or data changed. |
| Approval gate | Implementation must not begin until this document is approved. |

## How to read this document

Every non-obvious statement is labelled:

- **[VERIFIED]** — observed directly in the repository, in an official first-party source, or in an indexed bibliographic record during this stage. The observation is reproducible from the cited location.
- **[RECOMMENDED]** — a design decision proposed by this plan. It is not currently implemented.
- **[ASSUMPTION]** — believed but not confirmed. Must be resolved before the dependent work ships.
- **`UNVERIFIED`** — could not be confirmed from a credible source. Nothing marked `UNVERIFIED` may be used as a basis for a user-facing claim, a credential, or an expert attribution.

Two rules govern the whole document:

1. **Popularity is not evidence.** Followers, book sales, press coverage, and course enrolments are recorded as reach metrics only. They never raise an evidence class.
2. **No invented facts.** No credential, endorsement, study result, sample size, or affiliation appears here unless it was traced to a source. Where the source is the person's own marketing, that is stated.

---

## 1. Architecture findings

### 1.1 Verified current state

**[VERIFIED]** The application is a static, multi-page site served from GitHub Pages / Cloudflare, with Supabase for auth and scan history, and a Cloudflare Worker as the only AI boundary.

| Layer | Component | Verified behaviour |
| --- | --- | --- |
| Pages | `index.html`, `survey.html`, `scan.html`, `results.html`, `account.html`, `docs.html` | Static pages; no server-rendered personalisation. |
| Scan | `app.js` + `guided-scan.mjs` (generated to `guided-scan.js`) | MediaPipe Face Landmarker, staged guided capture, validation gates, deterministic ratio metrics. No images, video, or raw landmarks are persisted. |
| Survey | `survey.html` | 8 questions: `mainGoal`, `biggestConcern`, `dailyTime`, `targetShape`, `targetAreas`, `preferredIntensity`, `weeklyFrequency`, `comfortRestrictions`, `exercisePreferences`. Stored in `localStorage.userProfile`. |
| Routine generation | `app.js` (`generateRoutine`) and a **second, duplicated inline implementation** in `results.html` (`askCurator`) | Both call the Worker directly with `model: "openai/gpt-oss-20b"`; both post-process with `engine.sanitizeRoutine`. |
| Library | `exercise-engine.mjs` → `exercise-engine.js` | 8 frozen exercises. `.mjs` is the source of truth; `.js` is a generated artifact with a header marker. |
| Persistence | `scan-store.mjs` → `scan-store.js` | Insert-only scan save with `unique (user_id, client_scan_id)` and duplicate-safe lookup. |
| Database | `supabase/migrations/202612130001_init.sql` | `user_profiles`, `scan_sessions`, RLS owner-only policies, `delete_own_account()` cascade. **No `routines` table exists.** |
| Dashboard | `account.js`, `account.html` | History list, two-scan comparison, stats, export, delete account. **No routine section whatsoever.** |

### 1.2 The critical persistence gap

**[VERIFIED]** The scan is saved to Supabase **before** the routine exists, and the routine is never saved at all:

- `app.js:1121` triggers the cloud save immediately after scanning.
- `results.html:545-546` writes the generated routine only to `localStorage.debloatRoutine` and `localStorage.debloatProgram`.
- `scan-store.mjs` maps `routine_snapshot: sanitizeForCloud(scan.routineSnapshot || null)` — a field nothing ever populates.
- The duplicate path in `saveScan` resolves to the **existing** row and returns early; it never issues an update.

Consequences, all verified:

1. `scan_sessions.routine_snapshot` is permanently `null` for every scan created by the current frontend.
2. A user who clears storage, switches device, or returns after a week loses their routine entirely.
3. The routine shown is **regenerated on every Results page load**, so "the routine" is not a stable object. Two visits can produce different plans for the same scan.
4. Progress cannot be tracked because there is no routine identity to attach adherence or follow-up data to.
5. The account dashboard cannot show routine history because no routine history exists.

This is the single largest structural blocker to the requested feature and is the reason this plan recommends a dedicated immutable table rather than `routine_snapshot`.

### 1.3 The AI boundary as it actually exists

**[VERIFIED in repository]** Both frontend call sites use:

- endpoint `https://debloat.fiokidahainiko.workers.dev/`
- body containing `model: "openai/gpt-oss-20b"`, goal/profile/history/validated scan context, and the eligible library
- no API key in the frontend

**[ASSUMPTION — cannot be verified in this stage]** The Groq → OpenRouter → Gemini provider chain lives inside the Worker. `COACH_AUDIT.md` records the chain as a Worker concern, but the Worker source is not in this repository. Therefore the following are **unverified and must be confirmed before Phase 3**:

- the exact provider order and failover conditions
- request schema validation and payload size limits
- rate limiting and abuse controls
- whether any web search or retrieval happens per request
- timeout, retry, and cost caps
- what the Worker logs, and whether prompt or payload content is retained

Nothing in this plan depends on changing that chain. The requirement is to **preserve** it.

### 1.4 What the approved library already guarantees

**[VERIFIED]** `sanitizeRoutine` is a hard allowlist:

- eligible IDs are computed from `normalizeProfile` + `getEligibleExercises` (goal, intensity, restrictions, discomfort history)
- unknown, blocked, or duplicate IDs are dropped
- every surviving exercise is **rebuilt from the library object**, so the model cannot alter instructions, safety text, duration, or contraindications
- a routine with zero surviving exercises returns `null`, and the caller falls back to `buildFallbackRoutine`

This is the correct security posture and must not be weakened. The gap is **content**: the library carries a free-text `evidence` string and `reviewStatus: "awaiting qualified review"`, but no evidence class, no citation, no expert attribution, and no per-exercise "why this was chosen for you" rationale.

### 1.5 What does not exist yet

**[VERIFIED absent]** No expert knowledge library, no citation store, no evidence taxonomy, no routine table, no routine API, no adherence model, no follow-up flow, no routine UI on the dashboard, no per-exercise rationale, and no claims-validation test.

---

## 2. Files and functions

### 2.1 Files that must change (and why)

| File | Current role | Planned change | Phase |
| --- | --- | --- | --- |
| `exercise-engine.mjs` | Source of truth for library, eligibility, ranking, fallback, sanitizer | Add library version constant; add `evidenceClass`, `citations`, `expertIds`, `rationale`, `expectedEffect`, `limitations` per exercise; add `validateLibrary()` self-check; extend `sanitizeRoutine` to verify evidence class and attach rationale | 2 |
| `exercise-engine.js` | Generated artifact | Regenerate from `.mjs`; never hand-edit | 2 |
| `evidence/experts.json` *(new)* | — | Verified expert registry with source URLs, credentials, and verification status | 1 |
| `evidence/library.json` *(new)* | — | Canonical evidence library entries keyed by technique | 1 |
| `evidence/citations.json` *(new)* | — | Citation records (type, identifier, finding, limitations) | 1 |
| `evidence/README.md` *(new)* | — | Review workflow, class definitions, prohibited-claims list | 1 |
| `scan-store.mjs` → `.js` | Scan persistence | Add routine read/write helpers, adherence writes, follow-up writes, `listRoutines`, `loadRoutine` | 4 |
| `supabase/migrations/202612150001_routines.sql` *(new)* | — | `routines`, `routine_checkins`, `routine_followups`, RLS, immutability trigger | 4 |
| `results.html` | Duplicated inline AI + renderer | Extract the inline implementation to a shared module; save routine after generation; render evidence class, rationale, expectations, limitations; add adherence checklist entry point | 3–5 |
| `app.js` | Second AI path + routine renderer | Keep one code path; after scan save returns an ID, persist the routine linked to that scan | 3–4 |
| `account.js` / `account.html` | Dashboard | Add read-only routine history, routine detail, follow-up prompt, and comparison link | 6 |
| `coach-tests.mjs` | Existing coach tests | Extend for library validation, claims lint, sanitizer behaviour | 2 |
| `.github/workflows/*` | Deploy | Add `node --test` gate and library validation gate | 2 |

### 2.2 Functions to add or extend

**`exercise-engine.mjs`**

| Function | Contract |
| --- | --- |
| `LIBRARY_VERSION` | Frozen semver string; changes whenever any library entry changes |
| `validateLibrary()` | Throws on duplicate IDs, missing evidence class, missing citation for class A/B, missing `UNVERIFIED` marker on unverified expert, or a prohibited claim in any text field |
| `getExerciseById(id)` | Single lookup used by renderers and persistence |
| `describeSelection(exercise, profile)` | Returns the *library-authored* rationale for why this exercise matched this profile — never model-generated prose |
| `sanitizeRoutine(candidate, profile, history)` | Extended to reject any exercise whose `reviewStatus` is not approved, and to attach `evidenceClass`, `rationale`, `expectedEffect`, `limitations` from the library |

**`scan-store.mjs`**

| Function | Contract |
| --- | --- |
| `saveRoutine({client, routine, scanSessionId, clientRoutineId, surveySnapshot, measurementsSnapshot, meta})` | Insert-only; returns `{status, routineId}`; duplicate returns the existing ID |
| `listRoutines({client, limit})` | Owner-scoped list with scan linkage |
| `loadRoutine({client, routineId})` | Owner-scoped single routine |
| `saveCheckin({client, routineId, day, adherence, discomfort, notes})` | Upsert on `(routine_id, checkin_day)` |
| `saveFollowup({client, routineId, payload})` | Insert-only 21-day follow-up record |

**Worker (external, unverified source)** — must add a versioned request contract, schema validation, and a `libraryVersion` echo. No retrieval, no web search, no provider change.

### 2.3 Functions that must not change

**[VERIFIED]** Do not touch: `computeFaceGeometry`, ratio computation, `compareFrontalCaptures`, `rankExercises` scoring weights, `strongScanIsValid`-class validation gates, any threshold in `guided-scan.mjs`, `delete_own_account`, RLS policies on `scan_sessions`, or the PWA cache/versioning logic beyond a bump.

---

## 3. Verified expert research

Method: each person was traced to a first-party site or institutional profile. Credentials are quoted only where the first-party source states them. Where a claim exists only in marketing copy, it is recorded as **marketing**, not as a credential.

### 3.1 Included experts

#### Fumiko Takatsu — Face Yoga Method

| Field | Verified detail |
| --- | --- |
| Identity | Founder and creator of the Face Yoga Method |
| Source | `https://faceyogamethod.com/about/` |
| Verified credentials | M.A. in Anthropology (American-educated academic, taught English in Japan). States 22 years of teaching, 6 published books, and 1,133 certified teachers. |
| Not stated | No medical, dermatological, physiotherapy, or licensed healthcare credential is claimed on the official about page. |
| Evidence posture | Originator of a structured facial-exercise method with a large training programme. Popularity and teacher count are reach metrics, not clinical evidence. |
| Usable contribution | Sequencing and habit-formation concepts for facial exercise; relaxation and breath coordination. |
| Caution | Before/after galleries are self-published and not controlled studies. |

#### Danielle Collins — The Face Yoga Expert

| Field | Verified detail |
| --- | --- |
| Identity | Face Yoga teacher, author, teacher-trainer |
| Source | `https://www.faceyogaexpert.com/about` and the linked "About me" page |
| Verified credentials | First-class BA in Education/English; diplomas in Yoga, Face Massage, Relaxation, and Nutrition; 20 years of teaching experience; twice bestselling author. |
| Marketing language | "World Leading Face Yoga Expert" is self-description and press framing, not an awarded or accredited title. Recorded as marketing. |
| Not stated | No medical licensure. |
| Usable contribution | Gentle mobility progressions, relaxation-led sequencing, teacher-training structure, accessibility and modification patterns. |
| Caution | Do not reproduce course scripts, video sequences, or paid-programme structure. |

#### Ada Ooi — 001 London

| Field | Verified detail |
| --- | --- |
| Identity | Founder of 001 London; Integrative Chinese Medicine practitioner |
| Source | `https://www.001london.co.uk/pages/longevity-clinic-experts` |
| Verified credentials | Practitioner of full-spectrum Traditional Chinese Medicine; MSc in Neuropsychology; founder and lead of the 001 London clinic; creator of the MicroSculpt facial method. |
| Not stated | Specific statutory registration number or licensing body is not stated on the page reviewed. |
| Evidence posture | Professional practice (class C) for technique; the neuropsychology background is relevant to relaxation and nervous-system framing, not to facial reshaping. |
| Usable contribution | Slow, pressure-controlled facial work; nervous-system regulation framing; TCM-informed self-massage concepts. |
| Caution | Award and press claims on the site are self-published. Do not restate them as independent validation. |

#### Shelly Marshall — Beauty Shamans

| Field | Verified detail |
| --- | --- |
| Identity | Founder of Beauty Shamans |
| Source | `https://www.beautyshamans.com/pages/our-story` |
| Verified credentials | Founder; self-described focus on skin, massage, reflexology, and lymphatic work; formulator of the skincare line. |
| **`UNVERIFIED`** | **Formal licensure, esthetician certification, massage licence, or manual-lymphatic certification is not stated in the official bio.** Any credential beyond "founder" must remain `UNVERIFIED`. |
| Evidence posture | Class C at best (professional practice), and only for techniques that are also independently documented. |
| Usable contribution | Lymphatic and massage-adjacent framing; self-care ritual structure. |
| Caution | The brand's "shaman"/"healer" language is metaphorical and must never be repeated as a medical claim. |

#### Sandra Lanshin Chiu — LANSHIN

| Field | Verified detail |
| --- | --- |
| Identity | Licensed acupuncturist; TCM practitioner; founder of LANSHIN |
| Source | `https://lanshin.com/pages/about` |
| Verified credentials | L.Ac.; D.A.C.M.; master's degree in Traditional Chinese Medicine (2005); study of TCM dermatology. |
| Evidence posture | Class C for technique (professional practice), with an academic TCM foundation. |
| Usable contribution | Gua sha technique safety, pressure direction, and contraindication language; facial gua sha as a cosmetic practice distinct from the medical scraping literature. |
| Caution | Medical gua sha research (stroke spasticity, pain) does **not** transfer to cosmetic facial gua sha. Keep the two literatures separate. |

#### Cecily Braden — Gua Sha Facial Fusion

| Field | Verified detail |
| --- | --- |
| Identity | Esthetician, educator, founder of CJB Spa & Wellness |
| Source | `https://cecilybraden.com/cecily-j-braden/` |
| Verified credentials | Esthetician and educator since 1994; teaching facial massage since 2003; creator of the Gua Sha Facial Fusion protocol and related training. |
| Evidence posture | Class C (professional practice and training lineage). |
| Usable contribution | Tool-handling mechanics, sanitation, pressure calibration, and treatment-room safety rules. |
| Caution | "Fusion" is a branded protocol name. Do not copy its sequence or training materials. |

#### Lisa Levitt Gainsley — The Lymphatic Message

| Field | Verified detail |
| --- | --- |
| Identity | Certified Manual Lymphatic Drainage therapist; author |
| Source | `https://www.lisalevittgainsley.com/about` |
| Verified credentials | Dual certification in Manual Lymphatic Drainage and Combined Decongestive Therapy; member of LE&RN and the NLN; author of *The Book of Lymph*. |
| Evidence posture | Highest-credibility practitioner source in this set for lymphatic technique. Still class C for cosmetic facial outcomes, because practitioner expertise is not a trial. |
| Usable contribution | Light-pressure directionality, "stretch the skin, do not drag it" principle, and the distinction between lymphatic drainage and "detox". |
| Caution | Never use "detox", "flush toxins", or "drain toxins" — the lymphatic system does not work that way and the claim is class E. |

### 3.2 Excluded / unverified

#### "Zeta"

| Field | Result |
| --- | --- |
| Identity | **`UNVERIFIED`** |
| What was checked | Official-site search, name + platform searches, and general web search during this stage. No credible, attributable identity could be matched to a face/yoga/massage practitioner under this name. |
| Decision | **Excluded from the library and from all AI context.** |
| Re-entry condition | A first-party site, verifiable professional profile, or direct confirmation that establishes the person, their work, and their qualifications. Until then the name must not appear in prompts, UI, or content. |

If a specific practitioner named "Zeta" is intended, the exact full name, platform, and a first-party URL must be supplied. A first name alone is not an identity.

> **Stage 1.1 reconciliation (do not delete the finding above).** The Stage 1 finding stands with one correction of *scope*: the **account** `@zeta.psl` is now verified to exist on TikTok (see Section 17). The **natural person** behind it, their credentials, and any technique they teach remain `UNVERIFIED`. The exclusion decision is unchanged — no Zeta material may enter the approved library or AI context.

### 3.3 Additional candidate sources considered but not adopted

Sara Chapman (Face Yoga Method–adjacent practitioner), generic "face yoga" YouTube creators, and TikTok/Instagram routine accounts were reviewed only as **class D signals** — i.e. indications of what users are already doing. None met the bar for attribution. **[RECOMMENDED]** Do not attribute any library entry to a creator whose identity or training cannot be verified.

---

## 4. Source links and identity verification

### 4.1 First-party sources used (identity and credentials)

| Expert | URL | What it establishes |
| --- | --- | --- |
| Fumiko Takatsu | `https://faceyogamethod.com/about/` | Creator role, teaching history, books, certified-teacher count, M.A. Anthropology |
| Danielle Collins | `https://www.faceyogaexpert.com/about` | Teaching background, diplomas, authorship |
| Danielle Collins | `https://www.faceyogaexpert.com/resource_redirect/landing_pages/2149223039` | Self-described experience claims and showreel framing |
| Ada Ooi | `https://www.001london.co.uk/pages/longevity-clinic-experts` | Clinic role, TCM practice, MSc Neuropsychology |
| Ada Ooi | `https://www.001london.co.uk/pages/about-us` | Brand history and clinic framing |
| Shelly Marshall | `https://www.beautyshamans.com/pages/our-story` | Founder role and self-described focus (**licensure `UNVERIFIED`**) |
| Sandra Lanshin Chiu | `https://lanshin.com/pages/about` | L.Ac., D.A.C.M., TCM master's, dermatology study |
| Cecily Braden | `https://cecilybraden.com/cecily-j-braden/` | Esthetician since 1994, facial massage teaching since 2003 |
| Lisa Levitt Gainsley | `https://www.lisalevittgainsley.com/about` | MLD/CDT certification, professional memberships, authorship |

### 4.2 Scientific sources (bibliographic records verified)

| ID | Record | What it supports | Limits |
| --- | --- | --- | --- |
| PMID 29299598 · DOI 10.1001/jamadermatol.2017.5142 | Alam M et al., *JAMA Dermatology*, 2018 — at-home facial exercise programme | Modest improvement in cheek fullness and estimated facial age under blinded rating | Small single-arm study, no control group, mostly women, self-administered programme; **does not** show bone change, fat removal, or lasting lifting |
| PMID 41322034 | Systematic review, 2025 — facial exercises/yoga | Concludes the overall evidence base is insufficient: small samples, short follow-up, high risk of bias, predominantly female participants | Supports a *cautious* framing, not an efficacy claim |
| PMID 40439289 | RCT, 2025 — gua sha vs roller | Between-group comparison of gua sha and a facial roller over 8 weeks in 34 women | Very small sample, short duration, cosmetic outcomes only |
| PMID 40428798 | Trial, 2025 — face yoga | Additional small-trial evidence for facial exercise outcomes | Small; cannot be generalised to anatomy change |
| PMID 41980413 | Prospective controlled study, 2026 — face yoga after septorhinoplasty (70 patients: 43 intervention / 27 control, 14 days, blinded grading) | No difference at days 1 and 7; **significantly lower edema, ecchymosis, and discoloration at day 14** in the face-yoga group | Post-surgical population only. Does **not** generalise to ordinary morning puffiness or to "lymphatic detox" claims |
| PMID 36170573 | Review, 2023 — gua sha and jade roller | Existence of a review covering cosmetic tool use | **No abstract available** at the index; content could not be verified, so it may only be cited as a review, never for a specific finding |

**[ASSUMPTION]** Full citation metadata (author lists, volume, page ranges, exact protocol parameters such as session length and weekly frequency) was not re-extracted for every record in this stage. Before any citation is rendered in the UI or the library, the full record must be re-opened and the metadata transcribed verbatim. Planned gates: no citation ships without volume/pages/DOI and a one-line finding statement.

### 4.3 Identity verification standard

**[RECOMMENDED]** An expert may be attributed in the library only if **all** of the following hold:

1. A first-party site or an institutional/clinic profile page names the person and the practice.
2. At least one specific, checkable credential or role is stated **by that source**.
3. The technique attributed is publicly associated with that person by that source.
4. No `UNVERIFIED` field is load-bearing for the attribution.

Marketing superlatives ("world-leading", "celebrity facialist", "award-winning") are stored in a separate `marketingClaims` field and are never rendered as fact.

---

## 5. Evidence classifications

### 5.1 The taxonomy (fixed)

| Class | Definition | Permitted user-facing framing |
| --- | --- | --- |
| **A** | Credible scientific evidence: controlled trials or systematic reviews with adequate design for the specific claim | "Studied in a small trial for X" — with sample size and duration stated |
| **B** | Limited or emerging evidence: small, single-arm, short, or mixed findings | "Early, limited research suggests…" — never "proven" |
| **C** | Professional practice without independent evidence: established practitioner technique, plausible mechanism, no trial | "Used in professional practice; not proven in controlled research" |
| **D** | Popular social technique without adequate evidence | "Popular online; no reliable evidence" — may be shown only as an optional, clearly-labelled practice |
| **E** | Unsupported, misleading, or unsafe | **Never generated, never shown as a technique.** Appears only in the internal exclusion list |

### 5.2 Classification rules

**[RECOMMENDED]**

1. Evidence class is assigned **per claim**, not per exercise. A single exercise may be class B for "temporary subjective relaxation" and class E for "permanently lifts the jawline". The library therefore stores `claimsAllowed[]` and `claimsProhibited[]`.
2. A class A rating requires a study that directly measures the stated outcome in a comparable population. Borrowing evidence across outcomes is forbidden (e.g. post-rhinoplasty edema does not support "debloating" in healthy adults).
3. Mechanistic plausibility never upgrades a class. "Lymphatic flow" reasoning does not make a technique class A or B.
4. Expert reputation never upgrades a class. All seven included experts are class C for technique unless a specific claim is independently supported.
5. Any technique whose only support is a creator's own testimonial is class D.
6. Anything that promises bone remodelling, fat loss, permanent lifting, "detox", or disease treatment is class E **regardless of who teaches it**.

### 5.3 Required claim boundaries

These are hard product rules. They become automated lint tests in Phase 2.

**Never say or imply:**

- that any technique changes bone, skeletal shape, or the mandible
- that any technique removes, burns, or melts facial fat
- that any result is permanent
- that puffiness is "toxins" being "flushed" or "drained"
- that a routine can replace medical, dental, dermatological, or surgical care
- that a scan proves anatomical change or treatment success
- that a named expert endorses Debloat (no endorsement exists)

**Always include:**

- that visible change, if any, is usually temporary and modest
- that facial appearance is influenced by anatomy, bone, fat distribution, fluid, sleep, diet, and genetics
- that the scan measures surface ratios with real uncertainty and cannot attribute change to a routine
- the stop rule: pain, dizziness, numbness, worsening discomfort, or unexpected symptoms → stop and seek qualified care

### 5.4 Topic-level classification map

| Topic | Provisional class | Basis | Required caveat |
| --- | --- | --- | --- |
| Jaw relaxation / breathing | C | Relaxation practice, no facial-outcome trial | Frame as comfort and tension awareness, not "jaw slimming" |
| Facial exercise for cheek fullness | B | Alam 2018 + 2025 review says insufficient | "One small study; not proven; results vary" |
| Face yoga after facial surgery | B, narrow | PMID 41980413, post-rhinoplasty only | Only with clinician clearance; never generalised |
| Gua sha (cosmetic) | B–C | 34-woman RCT + practitioner tradition | Small sample; bruising risk; not for acne, broken skin, anticoagulants |
| Facial roller | C–D | Compared as control in 2025 RCT | No meaningful advantage demonstrated |
| Facial massage for puffiness | C | Practitioner tradition; mechanism plausible | Temporary at best; not fat or bone |
| Lymphatic-style light drainage | C | Certified practitioner tradition | Never "detox"; no evidence of toxin removal |
| Neck / posture / chin tuck | C | General musculoskeletal practice | Not a jawline-shaping intervention |
| Under-eye rest / cold / sleep | C | General self-care | Not a treatment for periorbital edema of medical cause |
| "Mewing" for bone change | D–E | Popular, no credible bone-change evidence in adults | Excluded from generation |
| Face "detox" massage | E | False mechanism | Excluded from generation |
| DIY tools / household scraping | E | Injury risk | Excluded |

**[ASSUMPTION]** These provisional classes must be confirmed by the qualified reviewer named in Phase 1. This table is the starting proposal, not the final ruling.

---

## 6. Evidence library structure

### 6.1 Design principle

**[RECOMMENDED]** The AI never receives free-form expert prose. It receives a **reviewed, structured, versioned library** and may only select IDs from it. All user-facing explanatory text is library-authored, not model-authored. This is what makes attribution, citation, and safety auditable.

### 6.2 Files

```
evidence/
  README.md            # taxonomy, review workflow, prohibited claims, versioning rules
  experts.json         # verified expert registry
  citations.json       # citation records
  library.json         # technique entries (canonical)
  exclusions.json      # class E techniques and banned claims
```

The canonical machine-readable source lives in JSON so both the browser engine and the Worker prompt builder can consume the same records. **[RECOMMENDED]** `exercise-engine.mjs` imports a generated `library.generated.mjs` derived from `library.json`, keeping one source of truth and a build check that fails on drift.

### 6.3 `experts.json` entry

```json
{
  "id": "fumiko-takatsu",
  "displayName": "Fumiko Takatsu",
  "role": "Creator of the Face Yoga Method",
  "credentials": ["M.A. Anthropology"],
  "credentialsSource": "https://faceyogamethod.com/about/",
  "verifiedAt": "2026-12-14",
  "verificationStatus": "verified",
  "unverifiedFields": [],
  "marketingClaims": ["22 years teaching", "1,133 certified teachers", "6 books"],
  "medicalLicensure": "none claimed",
  "usableFor": ["sequencing", "breath coordination", "habit formation"],
  "notUsableFor": ["clinical efficacy claims", "medical advice"],
  "notes": "Reach metrics recorded separately from evidence."
}
```

For Shelly Marshall: `"verificationStatus": "partial"`, `"unverifiedFields": ["formal licensure", "certification body"]`, `"medicalLicensure": "UNVERIFIED"`.

### 6.4 `library.json` technique entry

Extends the current exercise record. Existing fields are preserved unchanged so `sanitizeRoutine` keeps working during migration.

```json
{
  "id": "jaw-relax-breath",
  "libraryVersion": "2.0.0",
  "name": "Jaw Relaxation Breathing",
  "category": "jaw relaxation",
  "zone": "jaw",
  "targetAreas": ["jaw", "tension"],
  "purpose": "Reduce habitual jaw tension through relaxed breathing.",
  "evidenceClass": "C",
  "evidenceRationale": "Relaxation practice with plausible tension-reduction mechanism; no controlled trial for facial contour outcomes.",
  "citations": [],
  "expertIds": ["fumiko-takatsu", "danielle-collins"],
  "attributionNote": "Synthesised from published relaxation and facial-exercise teaching; no course material reproduced.",
  "expectedEffect": "May feel more relaxed in the jaw and face.",
  "limitations": "Does not change bone, fat, or jaw structure. Effect, if any, is temporary.",
  "rationaleTemplate": "Selected because you reported jaw tension and preferred a very gentle intensity.",
  "difficulty": "very gentle",
  "intensity": "gentle",
  "startingPosition": "Sit upright with shoulders relaxed and teeth slightly apart.",
  "steps": ["..."],
  "breathing": "Inhale for four counts and exhale for six.",
  "durationSeconds": 60,
  "repetitions": 4,
  "sets": 1,
  "restSeconds": 0,
  "safety": "Stop immediately for pain, dizziness, worsening discomfort, numbness, or unexpected symptoms.",
  "contraindications": ["jaw pain", "locking", "recent dental procedure without clearance"],
  "easierModification": "Use three comfortable breaths.",
  "alternatives": ["facial-reset-breath"],
  "reviewStatus": "awaiting qualified review",
  "reviewedBy": null,
  "reviewedAt": null,
  "source": "General relaxation practice; not a treatment claim.",
  "claimsAllowed": ["may help you feel more relaxed", "may reduce awareness of jaw clenching"],
  "claimsProhibited": ["slims the jaw", "melts fat", "reshapes bone", "detoxifies"]
}
```

### 6.5 Relationship to the exercise library

**[RECOMMENDED]** Two-tier model:

- **Tier 1 — approved exercises (8 now).** The only generatable units. Each maps 1:1 to an `exercise-engine` ID.
- **Tier 2 — evidence entries (many).** Documents, techniques, and expert contributions that inform Tier 1. A Tier 2 entry may exist without being generatable; it becomes generatable only when it is (a) reduced to a safe, self-administered instruction set, (b) mapped to a Tier 1 ID or added as a new approved exercise, and (c) signed off by the reviewer.

This prevents "research completeness" from turning into "AI can now prescribe anything".

### 6.6 Review workflow

1. Draft entry with provisional class and citations.
2. Automated checks: schema valid; class present; A/B have ≥1 citation; no prohibited phrases; expert IDs resolve to `verified` or `partial`.
3. Qualified reviewer sign-off (see risks — the reviewer is not yet named).
4. `reviewStatus: "approved"` + `reviewedBy` + `reviewedAt`.
5. Library version bump.
6. Only then does the entry appear in AI-eligible context.

**[RECOMMENDED]** Until a reviewer is contracted, every entry stays `awaiting qualified review`, and the product must present the library as general wellness content rather than reviewed clinical content.

### 6.7 Copyright and attribution rules

**[VERIFIED as constraint from the brief, enforced by plan]** Do not copy paid course material, scripts, videos, or exact presentations. Every instruction set must be an original synthesis. Attribution is credit for a tradition or lineage, not a reproduction. `attributionNote` must make this explicit per entry, and no entry may contain more than a short factual description of a named branded protocol.

---

## 7. Database architecture

### 7.1 `routine_snapshot` vs a dedicated table

| Criterion | `scan_sessions.routine_snapshot` (current column) | Dedicated `routines` table |
| --- | --- | --- |
| Immutable history | Possible, but the row is insert-only at scan time — the routine does not exist yet | Natural: insert-only rows |
| Multiple routines per scan | Not possible (one JSON column) | Possible and expected |
| Adherence linkage | Would require JSON surgery and violates immutability | Clean FK target |
| Follow-up linkage | Same problem | Clean FK target |
| Query "my routines" | Requires scanning all scans and parsing JSON | Indexed query |
| Deletion semantics | Cascades with the scan — deleting a scan silently destroys routine history | Independent cascade rules can be chosen |
| Export | Awkward | Straightforward |
| Legacy compatibility | Already in schema and export | Requires a new read path |

**Decision: dedicated `routines` table is the canonical store.** **[RECOMMENDED]** Keep `routine_snapshot` in place, unused for new routine data, and populate it only if a compatibility need appears; do not build new features on it. Do **not** drop the column in the first migration — it is part of `result_snapshot`-era exports and dropping it risks breaking existing exports.

### 7.2 Proposed schema (not applied in Stage 1)

```sql
-- Routines: immutable, user-owned, linked to the scan that motivated them.
create table if not exists public.routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_routine_id text not null,
  scan_session_id uuid references public.scan_sessions (id) on delete set null,
  supersedes_routine_id uuid references public.routines (id) on delete set null,

  -- Provenance
  generation_source text not null check (generation_source in ('ai', 'fallback', 'import')),
  provider text,
  model_name text,
  prompt_version text not null,
  engine_version text not null,
  library_version text not null,
  measurement_version text,
  scan_schema_version text,

  -- Inputs frozen at generation time
  survey_snapshot jsonb,
  measurements_snapshot jsonb,
  profile_snapshot jsonb,
  history_snapshot jsonb,

  -- Output
  routine jsonb not null,
  routine_hash text not null,
  duration_days integer not null check (duration_days between 1 and 14),
  weekly_frequency integer,

  created_at timestamptz not null default now(),
  unique (user_id, client_routine_id)
);

create index if not exists routines_user_created_idx
  on public.routines (user_id, created_at desc);
create index if not exists routines_scan_idx
  on public.routines (scan_session_id);

-- Adherence check-ins.
create table if not exists public.routine_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  routine_id uuid not null references public.routines (id) on delete cascade,
  checkin_day integer not null check (checkin_day between 1 and 21),
  adherence text not null check (adherence in ('completed', 'partial', 'skipped')),
  discomfort boolean not null default false,
  discomfort_note text check (char_length(discomfort_note) <= 500),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  unique (routine_id, checkin_day)
);

-- Optional ~21-day follow-up.
create table if not exists public.routine_followups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  routine_id uuid not null references public.routines (id) on delete cascade,
  followup_scan_session_id uuid references public.scan_sessions (id) on delete set null,
  adherence_summary jsonb,
  experience jsonb,
  discomfort_reported boolean not null default false,
  created_at timestamptz not null default now(),
  unique (routine_id)
);
```

### 7.3 Immutability

**[RECOMMENDED]** Enforce at the database, not in the client:

```sql
create or replace function public.routines_block_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'routines are immutable; insert a new row with supersedes_routine_id';
end;
$$;

create trigger routines_no_update
  before update on public.routines
  for each row execute function public.routines_block_mutation();
```

Deletion is allowed **only** through account deletion (cascade). No user-facing "delete routine" endpoint in Phase 4 — history integrity is the point. **[ASSUMPTION]** This must be reconciled with GDPR erasure expectations; account deletion covers it, per-routine deletion does not need to.

### 7.4 RLS

Owner-only select/insert; no update policy; no delete policy for `authenticated`:

```sql
alter table public.routines enable row level security;
revoke all on public.routines from anon;
grant select, insert on public.routines to authenticated;

create policy "routines_select_own" on public.routines
  for select to authenticated using (user_id = (select auth.uid()));
create policy "routines_insert_own" on public.routines
  for insert to authenticated with check (user_id = (select auth.uid()));
```

Same shape for `routine_checkins` (select/insert/update) and `routine_followups` (select/insert only). Every write must also verify the referenced `routine_id` belongs to the caller — RLS on the child row alone is insufficient because a malicious client could reference another user's routine ID. Use a `with check` that subqueries `routines` under RLS, or a `security definer` helper.

### 7.5 Versioning and reproducibility

A routine row must be sufficient to explain itself years later. Therefore it stores: `library_version`, `engine_version`, `prompt_version`, `measurement_version`, `scan_schema_version`, the full sanitized `routine` JSON (including library text for each exercise, not just IDs), and the input snapshots. **[RECOMMENDED]** `routine_hash` = SHA-256 of the canonicalised `routine` JSON, used to detect accidental drift and to make caching safe.

Rationale: if `library.json` later changes an instruction, the old routine must still render exactly as the user received it. Rendering live from library IDs would silently rewrite history.

### 7.6 Deletion and export

- Account deletion: existing `delete_own_account()` cascades `auth.users` → `routines` → `routine_checkins`/`routine_followups`. **[VERIFIED]** the cascade pattern already exists for `scan_sessions`.
- Export: extend `exportPayload` in `scan-store.mjs` to include routines, check-ins, and follow-ups, with explicit schema version.

---

## 8. AI workflow

### 8.1 Contract

**[RECOMMENDED]** The Worker keeps Groq → OpenRouter → Gemini and gains a versioned, validated request/response contract. The frontend sends:

```json
{
  "contractVersion": "routine-v1",
  "libraryVersion": "2.0.0",
  "profile": { "primaryGoal": "...", "dailyTime": 5, "preferredIntensity": "...", "weeklyFrequency": 4, "comfortRestrictions": "...", "targetAreas": "..." },
  "scan": { "validationStatus": "valid", "metrics": { "...": "..." }, "quality": { "...": "..." } },
  "history": { "discomfortExerciseIds": [], "completedDays": 0 },
  "eligibleExercises": [ { "id": "jaw-relax-breath", "name": "...", "evidenceClass": "C", "purpose": "...", "durationSeconds": 60 } ]
}
```

Rules:

1. **Only `validationStatus === "valid"` scans may contribute measurements.** Invalid or missing scans produce a routine with `scanUsed: false` and no measurement-derived claims. **[VERIFIED]** this matches existing behaviour, where invalid scans are excluded from comparison; the same principle must hold for generation.
2. `eligibleExercises` is computed client-side by the existing engine. The Worker may not add IDs.
3. The model returns **selection and ordering only**, plus a short rationale keyed to library-provided rationale templates.

### 8.2 Prompt contract (response)

```json
{
  "programTitle": "...",
  "summary": "...",
  "selectedReason": "...",
  "durationDays": 4,
  "weeklyFrequency": 4,
  "days": [
    { "dayNumber": 1, "focus": "...", "exerciseIds": ["jaw-relax-breath", "cheek-mobility"], "rationale": { "jaw-relax-breath": "..." } }
  ],
  "safetyNotes": ["..."],
  "limitations": ["..."]
}
```

The model must **not** return instructions, durations, contraindications, or citations. Those are attached from the library by `sanitizeRoutine`. This eliminates the entire class of hallucinated-instruction failures.

### 8.3 Validation chain

```
model output
  → JSON parse (reject on failure)
  → shape validation (days array, known fields, bounded lengths)
  → ID allowlist check (= sanitizeRoutine)
  → library attachment (instructions, safety, evidence class, citations)
  → claims lint (prohibited phrases → drop the phrase, keep the routine)
  → duration recomputation (calculateRoutineDuration, ignore model numbers)
  → persist
```

If any step empties the routine: fall back to `buildFallbackRoutine`, set `generation_source: "fallback"`, and tell the user plainly that a standard plan was used.

### 8.4 What the AI must explain for every routine

- why each exercise was selected for this profile (library rationale, not model prose)
- how to do it (library instructions)
- duration and frequency (computed, not model-supplied)
- realistic expectations (library `expectedEffect`, always hedged)
- limitations (library `limitations` + global caveat)
- safety stop conditions (library `safety`)

### 8.5 Cost and latency controls

**[RECOMMENDED]**

- No per-generation web search. The knowledge base is static and versioned.
- Send a compact eligible-exercise list (max 8), not the full corpus.
- Cap output tokens; the response is small by design.
- Client-side guard: one generation per scan unless the user explicitly regenerates. Currently Results regenerates on **every load** — this must stop, both for cost and for stability.
- Optional server-side cache keyed by `hash(profile + scanId + libraryVersion)`.
- Preserve provider failover order; do not add a fourth provider.

### 8.6 Failure modes

| Failure | Behaviour |
| --- | --- |
| Worker unreachable | Deterministic fallback routine, clearly labelled |
| All providers fail | Fallback + retry affordance, no silent empty state |
| Invalid JSON | Fallback |
| Unknown exercise IDs | Those IDs dropped; if none survive, fallback |
| Prohibited claim in model text | Phrase stripped; routine kept |
| Invalid scan | Routine generated without measurement input; UI states this |
| No survey | Block generation; send user to survey |

---

## 9. Progress workflow

### 9.1 The intended loop

```
Survey + guided scan
      ↓
Validated scan saved to Supabase  →  scan_session_id
      ↓
Routine generated (AI or fallback)
      ↓
Routine saved as immutable row, linked to scan_session_id
      ↓
Daily practice + optional adherence check-in
      ↓
Optional ~21-day follow-up (adherence, discomfort, experience)
      ↓
Second scan (same setup, same conditions)
      ↓
Uncertainty-aware comparison
      ↓
Optional new routine (supersedes the old one; old row untouched)
```

### 9.2 Stage-by-stage requirements

**First scan.** **[VERIFIED]** already implemented: staged capture, validation status, quality metadata, limitation strings.

**Routine.** Must be persisted before the user leaves Results. **[RECOMMENDED]** Generation is blocked until the scan save resolves (or the user explicitly chooses local-only mode), so `scan_session_id` is real and the routine is attributable.

**Save.** Insert-only with `unique (user_id, client_routine_id)`, so a double-submit or retry resolves to the same row. Same pattern as `saveScan`.

**Adherence.** One check-in per routine per day (`unique (routine_id, checkin_day)`). Three states: completed / partial / skipped. Optional discomfort flag and note. **[RECOMMENDED]** Keep it to a single tap; long forms kill adherence data.

**Follow-up at ~21 days.** Shown when `now() - created_at >= 18 days` and no follow-up exists. Asks exactly three things: how many days were completed, whether anything hurt, and how the face felt. **[RECOMMENDED]** Do not ask leading questions ("did your jawline improve?"). Ask open, neutral questions.

**Second scan.** Requires: a saved routine, at least one prior valid scan, and a new valid scan. Must prompt for comparable conditions (same time of day, lighting, camera distance, no recent salt/alcohol, no recent exercise) — otherwise the comparison is not interpretable.

**Comparison.** **[VERIFIED]** `compareScanSessions` already: filters to valid scans only, reports rejected scans with reasons, computes population statistics per ratio, reports `relativeVariation`, records tendency agreement, and explicitly refuses to claim improvement or anatomical accuracy. Reuse it unchanged. The routine layer must **not** add directional language on top of it.

### 9.3 Uncertainty language (required)

Every comparison surface must state, in substance:

- these are surface ratio measurements, not anatomical measurements
- variation between sessions includes capture variation, not only real change
- a routine cannot be credited for a change without a controlled comparison, which this product does not perform
- matching or mismatching tendency labels are not evidence of accuracy

### 9.4 Reminders

**[VERIFIED]** `setupRemindersButton` exists in `results.html` and is local-only. **[RECOMMENDED]** Keep reminders local/opt-in in this stage. Server-side push or email reminders add consent, deliverability, and privacy scope; defer them and treat them as a separate decision.

### 9.5 What progress tracking must never do

- Never show a "before/after" that implies causation.
- Never compute a single "progress score".
- Never compare routines against each other as better/worse.
- Never hide adherence when presenting outcomes — adherence must be shown alongside any comparison.
- Never let a missed follow-up block access to the routine.

---

## 10. Privacy and security

### 10.1 Data inventory

| Data | Location now | Sensitivity | Plan |
| --- | --- | --- | --- |
| Camera frames / landmarks | Device only | High | **Must remain device-only.** No change. |
| Derived ratio metrics | `localStorage` + `scan_sessions.measurements` | High | Unchanged; routines store a frozen copy for explainability |
| Survey answers | `localStorage` + `survey_snapshot` | Medium | Frozen into `routines.survey_snapshot` |
| Routine | `localStorage` only | Medium | Moved to owner-scoped table |
| Adherence / discomfort | none | Medium–high | New owner-scoped tables |
| Expert/citation library | none | Public | Static files, public by design |

### 10.2 Controls

- **[VERIFIED]** RLS owner-only on `user_profiles` and `scan_sessions`, with `using` + `with check` on `user_id`.
- **[RECOMMENDED]** Identical pattern for the new tables, plus parent-ownership verification on child inserts.
- **[RECOMMENDED]** No service-role key anywhere in the frontend. Any privileged operation stays in a `security definer` function or the Worker.
- **[RECOMMENDED]** No PII in prompts. The Worker receives goals, restrictions, and ratios — no name, email, or user ID. Add a request-level assertion that strips `user_id` before forwarding.
- **[RECOMMENDED]** Worker must not log request bodies containing survey free-text. **[ASSUMPTION]** current logging behaviour is unknown.
- **[RECOMMENDED]** Retention: routines persist until account deletion. No routine content in analytics events.
- **[RECOMMENDED]** Export and deletion must both include routine data, verified by test.

### 10.3 Abuse and integrity

- Client cannot grant itself a routine: the Worker validates IDs, and the client sanitizer validates again.
- Client cannot attach a routine to another user's scan: RLS plus an explicit ownership check on insert.
- Client cannot rewrite history: database trigger.
- Rate limiting lives in the Worker (**[ASSUMPTION]** currently unknown) and must be confirmed before routine saves go live, otherwise a compromised client can inflate table size.

### 10.4 Legal/claims surface

Adding named experts raises the stakes: attribution errors become misrepresentation, and efficacy language becomes a consumer-protection issue. **[RECOMMENDED]** Ship a short "How we source and rate techniques" page (`docs.html` or a sibling page) that explains classes A–E, states that no expert endorses Debloat, and links every citation.

---

## 11. Frontend changes

### 11.1 Problems to fix first

**[VERIFIED]** `results.html` contains a full duplicate of the AI call, JSON parsing, sanitization, and rendering logic that also exists in `app.js`. This duplication is already a source of drift (documented in `TECHNICAL_AUDIT_REPORT.md`). Adding routine persistence and evidence rendering to both copies would double the defect surface.

**[RECOMMENDED, Phase 3]** Extract to `routine-client.mjs` → `routine-client.js`:

- `requestRoutine(payload)`
- `sanitizeAndEnrich(candidate, profile, history)` (wraps engine)
- `renderRoutine(container, routine, options)`
- `persistRoutine(routine, scanSessionId)`

`results.html` and `app.js` both consume it. `results.html` keeps its inline CSS but loses its inline logic.

### 11.2 Rendering requirements

Each exercise card must show, from library data only:

- name, purpose, evidence class badge (e.g. "Class C — professional practice")
- "Why this was chosen" (library rationale)
- how to do it, breathing, duration, frequency
- realistic expectations + limitations
- safety stop rule
- citation link(s) where class A/B

Routine-level: total time, days, weekly frequency, generation source (AI vs standard plan), library version, and the global caveat.

### 11.3 New UI surfaces

| Surface | Behaviour |
| --- | --- |
| Results: save state | "Saved to your account" / "Saved on this device only" / retry |
| Results: check-in | One-tap today's practice: done / partly / skipped |
| Account: routines | List of routines with date, scan link, adherence summary |
| Account: routine detail | Immutable snapshot + evidence + citations + check-in history |
| Account: follow-up | Appears at ~day 18–21; three neutral questions |
| Account: comparison | Existing comparison + "adherence during this period" context |

### 11.4 Constraints

- Preserve branding, PWA install flow, and cache versioning. Bump the PWA cache only when shipping.
- Preserve auth gating on Results.
- No layout rewrite; extend existing card and dashboard patterns.
- All new text must pass the claims lint.
- Keep `.mjs` authoritative; regenerate `.js` and include the existing generated-file header.

### 11.5 Accessibility

**[RECOMMENDED]** Evidence badges must not rely on colour alone; each badge carries a text label. Check-in controls must be reachable by keyboard and have visible focus. Longer rationale text must remain readable at 200% zoom.

---

## 12. Backend / Worker changes

**[ASSUMPTION]** The Worker source is not in this repository, so all of this is specified as a contract to be implemented and verified against the live Worker.

### 12.1 Required, non-negotiable

1. Preserve Groq → OpenRouter → Gemini order and failover semantics.
2. Preserve the existing model ID unless a deliberate, documented change is approved.
3. Validate the request against `routine-v1`; reject unknown fields and oversized payloads.
4. Reject any request whose `eligibleExercises` contains IDs outside the shipped library version.
5. Reject or strip any attempt by the client to inject instructions, safety text, or citations.
6. Enforce rate limits and a request timeout per provider.
7. Return a structured error the client can map to the fallback path.

### 12.2 Recommended

- Echo `libraryVersion` and `promptVersion` in the response so the client can detect a version mismatch.
- Refuse to serve a routine if the client's `libraryVersion` is older than the minimum supported.
- Cache by `hash(profile, scanId, libraryVersion)` with a short TTL to cut cost on reloads.
- Log only: timestamp, provider used, latency, token counts, outcome, `libraryVersion`. Never log survey free text.
- Add a `/health` style endpoint that reports provider availability without exposing keys.

### 12.3 Prompt content rules

- No expert names in the model prompt unless needed for ordering; attribution is attached client-side from the library. This avoids the model inventing endorsements.
- No instruction to "personalise" beyond selection; personalisation is selection + library rationale.
- Explicit output schema and an explicit prohibition on medical claims and on inventing exercises.

---

## 13. Supabase changes

### 13.1 Migration plan

**[RECOMMENDED]** One additive migration, no destructive changes:

`supabase/migrations/202612150001_routines.sql`

Contents, in order:

1. `create table public.routines` (+ indexes, unique constraint)
2. `create table public.routine_checkins` (+ unique)
3. `create table public.routine_followups` (+ unique)
4. `enable row level security` on all three
5. `revoke all ... from anon`; `grant select, insert` (and `update` for check-ins) to `authenticated`
6. Owner-only policies with parent-ownership checks
7. Immutability trigger on `routines`
8. `comment on table/column` for each new object
9. No changes to `scan_sessions`, `user_profiles`, `delete_own_account`, or existing policies

### 13.2 Compatibility

- `delete_own_account()` needs no change: `auth.users` cascade reaches the new tables through `user_id` FKs.
- `scan_sessions.routine_snapshot` stays; it is simply not written by the new path.
- Exports gain new sections; the export schema version must bump, and the reader must tolerate its absence in old payloads.

### 13.3 Rollout and safety

- Migration must be re-runnable (`if not exists`, `drop policy if exists`).
- Apply to a staging project first; verify RLS with two distinct users.
- Backfill is **not** required: no routine data exists to migrate. **[VERIFIED]** `routine_snapshot` is null everywhere the current frontend writes.
- Rollback: drop the three tables. No existing data is touched.

### 13.4 Explicitly out of scope for this stage

No migration file is created now. No SQL is executed. No Supabase configuration, auth provider, or policy is modified in Stage 1.

---

## 14. Testing plan

Baseline: **[VERIFIED]** 196 tests passing at HEAD `773201d` via `coach-tests.mjs` and the existing suite.

### 14.1 Unit

| Area | Cases |
| --- | --- |
| Library validation | duplicate IDs rejected; missing class rejected; A/B without citation rejected; prohibited phrase rejected; expert ID must resolve |
| `sanitizeRoutine` | unknown IDs dropped; blocked IDs dropped; instructions always from library; model-supplied duration ignored; empty result returns null |
| Duration | recomputed values match `calculateRoutineDuration`; model numbers never trusted |
| Fallback | always returns a valid routine; respects restrictions; never exceeds daily time |
| Claims lint | each prohibited phrase family is caught in every text field |
| Versioning | `LIBRARY_VERSION` changes when library changes; routine hash stable across key ordering |

### 14.2 Integration

- Generate → sanitize → persist → reload → identical render (immutability across versions).
- Duplicate submit with the same `client_routine_id` returns the same row.
- Routine linked to a scan that is later rejected still renders (it is a historical artifact).
- Invalid scan → routine generated with `scanUsed: false`; UI states it.
- Provider failure → fallback persisted with `generation_source: "fallback"`.

### 14.3 Database / security

- User A cannot select, insert against, or infer User B's routines (RLS test with two sessions).
- Child insert referencing another user's `routine_id` fails.
- Update on `routines` raises.
- Account deletion removes routines, check-ins, and follow-ups.
- Export includes routine data and remains importable.
- Migration is idempotent (run twice).

### 14.4 End-to-end

1. Survey → scan → routine → save → visible in dashboard.
2. Reload Results: routine is **not** regenerated; the saved one loads.
3. Clear local storage: routine still loads from the account.
4. Complete check-ins → follow-up appears at day 18–21 → submit → stored once.
5. Second scan → comparison shows uncertainty language and adherence context.
6. Sign out → routines inaccessible.
7. Delete account → everything gone.

### 14.5 Content tests

- No user-facing string contains: "detox", "flush toxins", "melts fat", "permanently", "resculpts bone", "guaranteed", "clinically proven" (unless quoting a study verbatim in a citation block).
- Every class A/B exercise renders at least one citation with DOI/PMID.
- Every expert attribution resolves to a `verified` or `partial` record.
- `UNVERIFIED` never renders as a credential.

### 14.6 Regression guards

- Measurement formulas, thresholds, and validation gates unchanged (assert version strings and selected constants).
- Existing 196 tests still pass.
- `.js` artifacts match their `.mjs` sources (drift check in CI).

---

## 15. Risks and unresolved questions

### 15.1 Risks

| # | Risk | Severity | Mitigation |
| --- | --- | --- | --- |
| R1 | Medical/consumer claims implied by facial "reshaping" language | High | Class E exclusion list + automated claims lint + reviewer sign-off |
| R2 | Expert attribution error or implied endorsement | High | First-party-source standard; explicit "no endorsement" statement; `UNVERIFIED` fields blocked from rendering |
| R3 | Copyright: copying paid course content | High | Original synthesis only; `attributionNote` per entry; legal review before publishing expert-derived instructions |
| R4 | Unverified Worker internals (validation, rate limits, logging) | High | Contract defined here; verify against live Worker before Phase 3; add client-side limits regardless |
| R5 | Routine regenerated per page load persists as expected but silently changes content | Medium | Save-once semantics; generation only on explicit user action |
| R6 | Migration applied without RLS verification | High | Staging first, two-user test, review before production |
| R7 | Duplicate AI logic in `results.html` produces divergent behaviour | Medium | Extract to one module in Phase 3 |
| R8 | Generated `.js` drift from `.mjs` | Medium | CI drift check |
| R9 | Cost spike from reload-triggered generation | Medium | Explicit generation, caching, token caps |
| R10 | Adherence self-report bias undermines progress claims | Medium | Never claim causation; always show adherence alongside outcomes |
| R11 | Comparison across non-comparable scan conditions | Medium | Condition prompts; reuse existing uncertainty language |
| R12 | `routine_snapshot` consumers (exports) break if ignored | Low | Keep column; bump export schema |
| R13 | Named reviewer unavailable | Medium | Ship as "general wellness, not clinically reviewed" until signed off |
| R14 | PWA cache serves stale UI | Low | Version bump at deploy |
| R15 | Importing looksmaxxing framing (ranking, tiers, "chad") harms body image and contradicts the wellness positioning | High (Stage 1.1) | Keep the ecosystem out of product copy; no ranking language; no creator attribution |
| R16 | Someone on the team treats a creator's popularity as clinical authority | High | Sections 17–18: reach metrics never raise an evidence class; all five excluded |

### 15.2 Unresolved questions (must be answered before their phase)

1. **Who is the qualified reviewer?** No reviewer is named in the repository. Phase 2 cannot exit without one. Options: contracted dermatologist/physiotherapist, or ship as unreviewed wellness content with explicit labelling.
2. **What exactly does the Worker do today?** Provider order, validation, rate limits, logging, and cost caps are unverified. See Section 20 for the access needed to resolve this.
3. **Is "Zeta" a real, identifiable practitioner?** Currently `UNVERIFIED` and excluded. A full name plus first-party URL is required.
4. **Does Shelly Marshall hold a formal licence or certification?** Not stated in the official bio. Remains `UNVERIFIED`.
5. **Should routine deletion be user-accessible?** Current recommendation: no, for history integrity; account deletion is the escape hatch.
6. **Should `routine_snapshot` ever be populated?** Recommendation: no new writes; revisit only if an export consumer requires it.
7. **Is server-side reminder delivery in scope?** Recommendation: no, keep reminders local in this stage.
8. **What is the follow-up window?** Plan says ~21 days (18–21 trigger). Clinical input may adjust.
9. **Should new expert-derived exercises be added to the generatable library at all**, or should expert material remain explanatory only? Safer default: explanatory only until reviewed.
10. **How long are routines retained?** Proposal: until account deletion.

### 15.3 Explicit non-goals for Stage 1

No implementation, no schema application, no prompt changes, no measurement or threshold changes, no auth changes, no scan changes, no user data changes, no commit, no push, no deploy.

---

## 16. Phased roadmap

Each phase has an exit gate. No phase starts before the previous gate passes.

### Phase 1 — Evidence corpus (no user-visible change)

**Deliverables**
- `evidence/README.md`, `experts.json`, `citations.json`, `library.json`, `exclusions.json`
- Eight existing exercises enriched with `evidenceClass`, `citations`, `expertIds`, `rationaleTemplate`, `expectedEffect`, `limitations`, `claimsAllowed`, `claimsProhibited`
- Expert registry with 7 verified entries + 1 `UNVERIFIED` exclusion (Zeta)
- Claims lint script

**Exit gate**
- Every entry passes schema validation
- No prohibited phrase anywhere
- Every expert attribution traceable to a first-party URL
- Reviewer named **or** explicit decision to ship as unreviewed wellness content

**Risk if skipped:** the AI gains a library it cannot safely explain.

### Phase 2 — Library v2 in the engine

**Deliverables**
- `LIBRARY_VERSION`, `validateLibrary()`, `getExerciseById()`, `describeSelection()`
- Extended `sanitizeRoutine` (class + rationale attachment, review-status gating)
- Regenerated `exercise-engine.js`
- New unit tests; CI gates for validation and `.mjs`/`.js` drift

**Exit gate**
- All existing tests pass; new tests pass; behaviour of existing routines unchanged except added metadata

### Phase 3 — Single routine client + evidence UI

**Deliverables**
- `routine-client.mjs` / `.js`
- `results.html` inline logic removed; both pages use the shared client
- Evidence class badge, rationale, expectations, limitations, citations, generation-source label
- Generation only on explicit action; no regeneration on reload

**Exit gate**
- No duplicated AI code remains
- Reload does not call the Worker
- Every card renders library-sourced text only

### Phase 4 — Persistence (schema + save path)

**Deliverables**
- `202612150001_routines.sql` applied to staging, then production
- `saveRoutine`, `listRoutines`, `loadRoutine`, `saveCheckin`, `saveFollowup` in `scan-store.mjs` → `.js`
- Results saves the routine linked to `scan_session_id`; local-only mode clearly labelled
- RLS and immutability verified with two users

**Exit gate**
- Routine survives storage clear and device change
- Duplicate submit is idempotent
- No user can read or write another user's routine

### Phase 5 — Progress loop

**Deliverables**
- One-tap check-in
- Follow-up prompt at ~day 18–21 (three neutral questions)
- Second-scan flow with condition prompts
- Comparison augmented with adherence context, reusing `compareScanSessions` unchanged

**Exit gate**
- Comparison never claims improvement or causation
- Adherence always shown with outcomes
- Follow-up stored once per routine

### Phase 6 — Dashboard

**Deliverables**
- Routine history list, detail view, follow-up status, comparison links
- Export extended (schema version bump)
- Account deletion verified to cascade routine data

**Exit gate**
- Full loop reproducible by a new user in one session
- Export/import round-trip preserves routines

### Phase 7 — Hardening

**Deliverables**
- Worker contract verification against live deployment
- Rate limits and logging rules confirmed
- Cost monitoring
- Accessibility and performance pass
- Claims page live

**Exit gate**
- Documented evidence that the Worker enforces the contract
- No routine content in logs or analytics

---

## 17. Supplementary research — "Chad Rankings" creators (Stage 1.1)

### 17.1 Question, method and access limits

The Stage 1.1 brief added five creators associated with the "Chad Rankings" ecosystem: Zeta (`@zeta.psl`), Trevor Larcom, Vampfinalboss, Vmogsu and Bojack.

**[VERIFIED] Method actually used**

- TikTok public oEmbed and profile-embed endpoints (`/oembed?url=…`, `/embed/@handle`), which returned live display name, bio, follower and like counts. A deliberately non-existent control handle returned HTTP 400, so positive results are meaningful rather than reflexive.
- Direct fetch of first-party product pages (`chad-rankings.com/programs/*`).
- A public search index (DuckDuckGo lite) for identity corroboration, indexed video captions and third-party profiles.
- IMDb and aggregator snippets for acting credits.

**Deliberately not done**

- No login, account creation, direct messages, course purchase or app purchase.
- No video download, re-upload, or transcription of paid material.
- No scraping behind authentication, no private data.

**[VERIFIED] Hard limitation:** TikTok profile HTML is blocked by a WAF from this environment, so the video *bodies* could not be watched. Technique statements below rest on **publicly indexed captions and bios**, not on viewed instruction. That is enough to decide **exclusion**; it is not enough to authorise **inclusion**. No instruction from any of these creators is reproduced in this document.

**Consequence:** none of the five enters the approved library, the usable-expert register, or AI context in Stage 1.1. This is a deliberate safety decision.

### 17.2 Identity results

All counts below were read live on 2026-12-14 and will drift.

#### Zeta — `@zeta.psl`

| Field | Result |
| --- | --- |
| Verified accounts | TikTok `@zeta.psl`: 929.9K followers, 36.9M likes, 111 following, bio "No bio yet". Alt `@.zeta.psl`: 73.4K followers, bio "banned at 400k" (indexed). |
| Verified facts | The account exists, is large, and is publicly characterised as a looksmaxxing/hair/fitness creator. The `.psl` suffix ties it to the PSL/looksmaxxing scene. |
| `UNVERIFIED` | Legal name, age, nationality, any credential or training. A celebrity-biography aggregator asserts a name, date of birth and nationality; that page cites no sources and is **not used**. |
| Facial-wellness relevance | Low. Indexed topics are hair volume, physique, modelling and commentary. No facial technique is verifiable. |
| Status | **Person `UNVERIFIED`. Excluded from library and AI context.** |

#### Trevor Larcom — `@trevorlarcom`

| Field | Result |
| --- | --- |
| Verified accounts | TikTok `@trevorlarcom`: 904.4K followers, 131.1M likes, 586 following; bio "Actor 📺 #3 CHAD (Former #1 chad) i will rise again" (volatile; an older indexed snapshot read "#6 CHAD", 774K). Instagram `@trevorlarcom`: 271K, "Actor \| Fitness \| Cars". YouTube `@trevorlarcom_` exists; `@trevorlarcom` returns 404. |
| Verified identity | Working actor, IMDb `nm4776259`; credits include *Fresh Off the Boat*, *True Detective*, *Thunder Force*, *Fuller House*; born 21 April 2004. Self-identifies with Chad-ranking culture in his own bio. |
| `UNVERIFIED` | Any health, fitness or dermatological qualification. |
| Facial-wellness relevance | Moderate but unsafe. Indexed items: "How I Saved My Jawline: Tips and Secrets"; "Hard gum has done wonders for me #jawline"; a 130 lb weight-loss before/after; third-party press linking him to peptide discussion. |
| Classification | **D** for hard chewing gum. **E** for peptides presented as a beauty method. Weight loss is a real mechanism but **not a technique** and out of scope. |
| Status | **Identity verified as a public figure; excluded as an evidence source.** |

#### Vampfinalboss — `@vampfinalboss`

| Field | Result |
| --- | --- |
| Verified accounts | TikTok `@vampfinalboss`: 64.8K followers, 2.8M likes, 87 following; bio "Model & creator \| men's style + self-improvement. IG: vampfinalboss \| YT: vampfinalboss". Instagram `@vampfinalboss`: name "Samuel Battaglino" publicly displayed, 42K followers, 1,007 posts. |
| Verified facts | Model/creator publishing on diet, skincare, training and "attraction". A YouTube channel titled "Vamp Final Boss" exists, but the handle differs across indexed sources (`@vampfinalbosss` vs `@vampfinalboss`), so the **YouTube handle is not confirmed**. |
| `UNVERIFIED` | Any qualification. The claim that nicotine constricts facial blood vessels "by up to 40%" has no cited source. |
| Facial-wellness relevance | Grooming and skincare framing only. His own caption "bones did all the work #bonestructure" attributes appearance to bone — which supports our anti-claim position rather than any technique claim. |
| Classification | **C** for generic grooming/skincare. **E** for the nicotine vasoconstriction claim. |
| Status | **Account and public name linked; no qualified credential; excluded from approval.** |

#### Vmogsu

| Field | Result |
| --- | --- |
| Verified accounts | The briefed string maps to TikTok `@humblemogger`, display name "vmogsu": 763.1K followers, 31.7M likes, 818 following, bio limited to a contact email. Instagram `@humblemogger`: 175K, 4 posts. YouTube `@vmogsu` and `@vmogsv` exist. |
| Name collision | A separate TikTok account literally named `@vmogsu` exists with 18 followers. It is **not** the creator and must not be cited. |
| `UNVERIFIED` | Real identity, nationality, any qualification. Publicly described as a persona/meme figure ("looksmaxxing archetype"). |
| Facial-wellness relevance | None verified. Content is meme/physique/"mog" material. |
| Classification | n/a — no technique. |
| Status | **Alias verified; persona only; excluded.** |

#### Bojack

| Field | Result |
| --- | --- |
| Verified accounts | TikTok `@true_bojack`, display name "bojack": 13.2K followers, 508.5K likes, bio "alt". Because the bio itself says "alt", the **primary account is not confirmed**. |
| Indexed marketing | An Instagram caption describes "6'3 Pretty Boy Chad Aesthetics", "Fluffy Hair & Forward Growth Protocol", "Ascension Mode", "Leader of the 200k+ Self-Improvement Community", and "DM 'METHOD' to unlock…". |
| `UNVERIFIED` | Primary handle, legal name, any qualification. One indexed caption names "William"; that is **not** treated as confirmed. |
| Facial-wellness relevance | High risk. "Forward growth" is a bone-change claim. |
| Classification | **E** for the bone-change claim; **D** for any associated practice. The "METHOD" is a commercial funnel and is not reproduced or evaluated here. |
| Status | **Persona verified as extant; identity and primary handle `UNVERIFIED`; excluded.** |

### 17.3 What each is publicly associated with (caption level only)

| Creator | Publicly indexed topics | Facial-wellness relevance | Class | Required caveat |
| --- | --- | --- | --- | --- |
| Zeta | Hair volume, physique, looksmaxxing commentary, modelling | Low — no facial technique verified | n/a | Do not attribute techniques |
| Trevor Larcom | Jawline tips, "hard gum", 130 lb weight loss, peptide discussion in third-party press | Moderate but unsafe | D (gum), E (peptides) | Chewing load can aggravate TMJ; weight change is not a facial exercise outcome |
| Vampfinalboss | Diet, skincare, training, "bones did all the work", nicotine vasoconstriction claim | Grooming only | C (grooming), E (nicotine) | Unsupported figure; nicotine is harmful |
| Vmogsu | Looksmaxxing memes, physique, "mog" content | None | n/a | Persona, not practitioner |
| Bojack | "Forward growth" protocol, hair, "ascension", paid method funnel | High risk | E (claim), D (practice) | Adult bone does not remodel from tongue posture |

### 17.4 The "Chad Rankings" product itself

**[VERIFIED] Entities**

- iOS app "Chad Rankings - Face Rating AI", App Store id `6767222107`, listed developer Paul Etienne Rivet.
- Web properties `chad-rankings.com` (scan, programs) and `officialchadrankings.com` (leaderboard/community).
- TikTok `@chadrankings` (54 followers) whose bio reads "Daily routine to Glowup 💎 Search 'Chad Rankings' in AppStore".

**[VERIFIED] Published program inventory** (`chad-rankings.com/programs/`), reproduced here as *names and durations only* for classification — not as instruction:

| Program | Claim line | Exercises as published |
| --- | --- | --- |
| Sharp Jawline | "Defined jaw, sharp angles" | Hard Mewing 60s; Chin Tucks 45s; Chin Lift Stretch 30s; Jaw Isometric 45s; Jaw Glide 45s; Jaw Sculpting 45s; Neck Hyoid 30s |
| Hunter Eyes | "Sharp gaze, defined eye area" | Brow Lifts 20s; Eye Bag Reduction 30s; Palming Eye Press 45s; Circles Around Eyes 45s; Forehead Glide 30s |
| Hollow Cheeks | "High cheekbones, model look" | Cheek Lifts 30s; Cheek Puffs 45s; Smile Hold 20s; Lymphatic Cheeks 30s; Lymphatic Body 45s; Ice King 45s |
| Slim Nose | "Refined nose contour" | Nose Bridge Massage 30s; Nose Flares 15s; Slim Nose 30s; Forehead Glide 30s |
| Debloat & Drain | "Tight contours, no puffiness" | Lymp Circle 60s; Lymphatic Body 45s; Lymphatic Cheeks 30s; Circles Around Eyes 45s; Ice King 45s; Neck Massage 45s |
| Defined Neck | "Long neck, no double chin" | Neck Curl 45s; Neck Front 60s; Neck Hyoid 30s; Neck Massage 45s; Chin Tucks 45s; Chin Lift Stretch 30s |
| Glow Skin | "Luminous, even complexion" | Ice King 45s; Skin Warming 45s; Forehead Glide 30s; Lymphatic Cheeks 30s; Lymp Circle 60s |
| Height & Posture | "Stand tall, look taller" | 4 exercises, not itemised on the public page |

**Why this matters**

1. "Debloat & Drain" is a direct competitor to Debloat's core promise, and its claim ("no puffiness", "drain") is exactly the class E framing this plan forbids.
2. The inventory shows the vocabulary an AI would drift toward if given this ecosystem as context: mewing, jaw isometrics, nose contouring, "hyoid", "hunter eyes".
3. **Copyright:** program names, orderings and timers are someone else's commercial product. Do not copy names, sequences or claim lines.

### 17.5 Technique classification for this ecosystem

| Technique cluster | Public source | Class | Rationale | Safety action |
| --- | --- | --- | --- | --- |
| Lymphatic-style light massage ("lymph circle", "lymphatic cheeks", "drain") | Chad Rankings programs; mainstream facial-massage practice | **C** technique | Practitioner tradition (Gainsley, Lanshin, Braden); plausible fluid movement; no trial for contour change | Allow only as gentle self-massage; ban "drain/detox" wording |
| Cold/ice application ("Ice King") | Chad Rankings programs | **C** | Brief vasoconstriction may reduce visible puffiness temporarily | Time-limit; never prolonged direct ice; contraindicate cold sensitivity and rosacea |
| Neck massage | Chad Rankings programs | **C** | General relaxation/musculoskeletal practice | No carotid pressure; stop on dizziness |
| Chin tucks | Chad Rankings "Sharp Jawline", "Defined Neck" | **C** as posture, **D** as jawline shaping | Posture exercise; no bone remodelling | Keep as posture, never as "jaw definition" |
| Chin lift stretch | Chad Rankings programs | **C** | Gentle stretch | No forcing; stop on neck pain |
| Jaw isometric / jaw glide / "jaw sculpting" | Chad Rankings "Sharp Jawline" | **D** | No evidence of shape change; repetitive jaw loading can aggravate TMJ | Exclude from generation; TMJ screening if ever reconsidered |
| Hard mewing / "forward growth protocol" | Bojack marketing; "Hard Mewing" program | **D** practice, **E** claim | No credible evidence of adult cranial bone remodelling from tongue posture; marketing implies bone change | Exclude entirely; ban "forward growth" language |
| Nose bridge massage / "slim nose" / nose flares | Chad Rankings "Slim Nose" | **D** practice, **E** claim | Cannot alter nasal bone or cartilage; pressure can irritate skin | Exclude |
| Cheek puffs / cheek lifts / smile holds | Chad Rankings "Hollow Cheeks" | **C–D** | Facial muscle activation plausible; "hollow cheeks" implies fat loss it cannot produce | Only as general facial exercise with explicit limits |
| Brow lifts / "eye bag reduction" / palming | Chad Rankings "Hunter Eyes" | **C–D** | Palming is relaxation; "eye bag reduction" implies structural change | Allow rest/palming only; ban "hunter eyes" |
| Hard chewing gum | Trevor Larcom caption | **D** | Masseter hypertrophy possible but unproven as a cosmetic strategy; TMJ risk | Exclude; never recommend chewing loads |
| Nicotine / vasoconstriction claims | Vampfinalboss caption | **E** | Unsupported figure; nicotine is harmful | Exclude; add to prohibited claims |
| Peptides for facial appearance | Third-party press around Trevor Larcom | **E** for this product | Medical/prescription domain | Out of scope; never generated |
| Weight-loss-driven facial change | Trevor Larcom narrative | Real mechanism, **not a technique** | Fat loss changes facial fullness | Do not advise on weight; route to a clinician |
| Self-injury-adjacent practices (striking the face to "build bone") | Wider ecosystem; not attributed to any named creator here | **E** | Trauma risk, no evidence | Explicit exclusion entry |

### 17.6 Decision on library entry

**Nothing from these five creators enters the library in Stage 1.1.**

Future candidates, if ever pursued, must be re-sourced from qualified practitioners rather than these accounts:

- gentle lymphatic-style self-massage → could extend a reviewed entry, sourced to Gainsley/Lanshin/Braden and signed off by the reviewer;
- chin tucks and neck range → already covered by `posture-reset` and `neck-range`;
- cold application → possible optional variant of `under-eye-rest`, with contraindications;
- jaw loading, mewing, nose contouring, "hunter eyes", peptides, nicotine → permanently excluded.

**Attribution rule:** no creator in this section may be cited as an authority for any technique.

### 17.7 Open questions raised by this research

1. Which "Bojack" is intended, and what is the primary handle? Only an "alt" is confirmed.
2. Which "Vmogsu" is intended — the `@humblemogger` persona or the 18-follower literal handle?
3. Is Zeta's legal identity relevant to anything shipped? Recommendation: no.
4. Should the product reference this ecosystem at all? Recommendation: no — it imports the framing.
5. Is any of this content licensed for reuse? No licence found; assume none.
6. Does "Debloat & Drain" create trademark or passing-off risk for Debloat? Legal question, not technical.

---

## 18. Updated research register (Stage 1.1)

Additions only. Prior rows in Sections 3 and 4 are unchanged.

| # | Entity | Type | Verified link(s) | Class | Safety concern | Status | Next action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Zeta / `@zeta.psl` | Creator account | `tiktok.com/@zeta.psl` | n/a | Looksmaxxing/blackpill framing; body-image risk | Account verified; person `UNVERIFIED` | Keep excluded |
| R2 | Trevor Larcom | Actor / creator | `tiktok.com/@trevorlarcom`, `instagram.com/trevorlarcom`, `imdb.com/name/nm4776259` | D (gum), E (peptides) | TMJ from chewing load; peptide risk; weight advice out of scope | Identity verified; no qualification | Keep excluded |
| R3 | Vampfinalboss | Model / creator | `tiktok.com/@vampfinalboss`, `instagram.com/vampfinalboss` | C (grooming), E (nicotine claim) | Unsupported vasoconstriction figure; nicotine harm | Account and public name linked; no qualification | Keep excluded |
| R4 | Vmogsu | Persona | `tiktok.com/@humblemogger`, `instagram.com/humblemogger` | n/a | Meme framing; no health content verified | Alias verified; identity `UNVERIFIED` | Keep excluded |
| R5 | Bojack | Persona | `tiktok.com/@true_bojack` (alt) | E (forward growth), D (practice) | Bone-change claims; commercial funnel | Primary handle `UNVERIFIED` | Keep excluded |
| R6 | Chad Rankings (product) | Commercial app/site | `chad-rankings.com`, `officialchadrankings.com`, App Store `id6767222107` | Competitor context, not evidence | "Debloat & Drain", "no puffiness", bone/eye/nose claims | Verified | Cite only as competitor context; do not copy |
| R7 | Facial massage / lymphatic practice | Technique cluster | Gainsley, Lanshin, Braden (Section 3.1) | C | Pressure, bruising, carotid avoidance | Awaiting qualified review | Map to reviewed entry in Phase 1 |
| R8 | Cold/ice application | Technique cluster | "Ice King" (practice evidence only) | C | Cold injury, rosacea, sensory sensitivity | Awaiting qualified review | Decide optional variant |
| R9 | Hard mewing / forward growth | Technique cluster | Bojack marketing; "Hard Mewing" program | D practice / E claim | TMJ, false expectations | Excluded | Add to `exclusions.json` |
| R10 | Jaw isometrics / "jaw sculpting" | Technique cluster | "Sharp Jawline" program | D | TMJ aggravation | Excluded | Add to `exclusions.json` |
| R11 | Nose contouring exercises | Technique cluster | "Slim Nose" program | D/E | Skin irritation, false expectations | Excluded | Add to `exclusions.json` |
| R12 | Hard chewing gum | Technique cluster | Trevor Larcom caption | D | TMJ, masseter pain | Excluded | Add to `exclusions.json` |
| R13 | Peptides for facial change | Technique cluster | Third-party press | E | Medical risk | Excluded | Add to `exclusions.json` |
| R14 | Nicotine vasoconstriction claim | Claim | Vampfinalboss caption | E | Harmful and unsupported | Excluded | Add to prohibited claims |

Register rules unchanged: no entry reaches `approved` without a named qualified reviewer, and reach metrics never raise a class.

---

## 19. Decision checklist — routines table, check-ins, follow-ups

Not a schema. A list of decisions to approve, defer or reject before Phase 4. Defaults apply only where a decision is explicitly deferred.

### 19.1 Core persistence

| # | Decision | Options | Recommendation | If deferred |
| --- | --- | --- | --- | --- |
| D1 | Canonical routine store | `routine_snapshot` column vs dedicated table | **Dedicated `routines` table** | Snapshot fallback; lose adherence linkage |
| D2 | Immutability | DB trigger vs app discipline | **DB trigger blocking UPDATE** | Weaker guarantee |
| D3 | Idempotency | Unique client ID vs server-generated | **`unique(user_id, client_routine_id)`** | Retries may duplicate |
| D4 | Scan linkage | Required FK vs nullable | **Nullable FK, `on delete set null`** | Deleting a scan erases routine history |
| D5 | Version lineage | `supersedes_routine_id` chain vs overwrite | **Chain, never overwrite** | History lost |
| D6 | Stored content | IDs only vs full sanitised JSON | **Full JSON snapshot + IDs** | Old routines silently change when the library changes |
| D7 | Input snapshots | Survey/measurements/profile/history vs live re-read | **Store all four** | Routine becomes unexplainable |
| D8 | Version fields | Library/engine/prompt/measurement/scan-schema | **All five, not null** | Reproducibility gaps |
| D9 | Provenance | `ai` / `fallback` / `import` | **Enum, not null** | Cannot audit AI vs fallback |
| D10 | Hash | Store `routine_hash` | **Yes (SHA-256 of canonical JSON)** | No drift detection |

### 19.2 Access control

| # | Decision | Options | Recommendation | If deferred |
| --- | --- | --- | --- | --- |
| D11 | RLS model | Owner-only vs shared | **Owner-only, mirroring `scan_sessions`** | Blocking — do not ship |
| D12 | UPDATE/DELETE policies | Allow vs deny | **Deny for `authenticated`; cascade only via account deletion** | Users could rewrite history |
| D13 | Child-row ownership | Trust FK vs explicit check | **Explicit parent-ownership check on insert** | Cross-user write risk |
| D14 | Anon access | None vs read | **None** | Data exposure |
| D15 | Service key in frontend | Allowed vs never | **Never** | Critical vulnerability |

### 19.3 Check-ins

| # | Decision | Options | Recommendation | If deferred |
| --- | --- | --- | --- | --- |
| D16 | Granularity | Per day vs per exercise | **Per routine per day** | High friction, low completion |
| D17 | States | Binary vs three-way | **completed / partial / skipped** | Loses nuance |
| D18 | Discomfort capture | Boolean + note vs none | **Boolean + ≤500-char note** | Safety signal lost |
| D19 | Editing | Same-day edit vs immutable | **Allow same-day update, freeze after** | Typos permanent |
| D20 | Backfill | Any past day vs today/yesterday | **Today + yesterday only** | Retroactive inflation |
| D21 | Analytics | Any routine content vs none | **None** | Privacy breach |

### 19.4 Follow-up

| # | Decision | Options | Recommendation | If deferred |
| --- | --- | --- | --- | --- |
| D22 | Trigger | Fixed day 21 vs window | **Day 18–21 window** | Missed follow-ups |
| D23 | Uniqueness | One vs many per routine | **One (`unique(routine_id)`)** | Duplicate prompts |
| D24 | Questions | Leading vs neutral | **Three neutral items: days completed, discomfort, how it felt** | Bias in self-report |
| D25 | Second scan | Mandatory vs optional | **Optional; compare only when a valid second scan exists** | Lower completion |
| D26 | Reminders | Local vs server push/email | **Local only in this stage** | Consent/deliverability scope creep |
| D27 | Per-routine delete | Allowed vs account-only | **Account-only** | History integrity weakened |

### 19.5 Rollout

| # | Decision | Options | Recommendation | If deferred |
| --- | --- | --- | --- | --- |
| D28 | Migration filename | — | `202612150001_routines.sql` | Naming drift |
| D29 | Backfill | Required vs none | **None (no routine data exists)** | Wasted effort, false assumptions |
| D30 | Environment order | Prod-first vs staging-first | **Staging, two-user RLS test, then prod** | RLS bug in production |
| D31 | Reviewer gate | Ship unreviewed vs wait | **Ship labelled "general wellness, not clinically reviewed" until a reviewer signs off** | Claims risk |
| D32 | `routine_snapshot` | Drop vs keep | **Keep, stop writing** | Export breakage |

### 19.6 Sign-off block

- [ ] D1–D10 approved
- [ ] D11–D15 approved (blocking — do not ship without these)
- [ ] D16–D21 approved
- [ ] D22–D27 approved
- [ ] D28–D32 approved
- [ ] Reviewer decision recorded (D31) — **no reviewer is named or invented by this document**
- [ ] Stage 1.1 research accepted

---

## 20. Cloudflare Worker inspection — required access and information

The Worker is the only unverified runtime component. This lists exactly what is needed to inspect it **safely**, with no secret exposure and no setting changes.

### 20.1 What must be provided

**A. Source access (preferred)**

| Item | Why | Format |
| --- | --- | --- |
| `wrangler.toml` / `wrangler.jsonc` | Routes, environments, bindings, compatibility date | Redacted copy is fine; secret values not needed |
| Worker entry file | Provider chain, validation, error handling | Read-only copy or repo access |
| Imported modules (prompt builder, schema, rate limiter) | Full request path | Same |
| `wrangler deployments list` output | Which version is live | Read-only |
| Git commit / version ID of the live deployment | Reproducibility | Text |

**B. Platform access (only if source cannot be shared)**

| Item | Scope | Explicitly not required |
| --- | --- | --- |
| Cloudflare role | **Read-only**, or scoped token with Workers Scripts:Read, Account Analytics:Read, Logs:Read | Edit or deploy permission |
| Workers Logs / tail | Read-only, time-boxed | Ability to change logging |
| Settings page | View routes, bindings, cron, compatibility date | Changing any setting |
| Environment variable **names** only | Confirm which providers are configured | Secret values |

**C. Provider read-only visibility (cost and failover)**

| Provider | Needed | Not needed |
| --- | --- | --- |
| Groq | Usage/quota view, model list | API key value |
| OpenRouter | Usage/credit view, routing | Key value |
| Google (Gemini) | Quota/billing view | Key value |

**D. One synthetic test request**

A single request with a dummy profile, no PII and no real scan, recording only: HTTP status, latency, response shape, `libraryVersion` echo, error format. Not a load test.

### 20.2 What to record (redacted)

- Routes, methods, CORS policy
- Request schema, size limits, unknown-field handling
- Provider order, failover triggers, per-provider timeout, retry count
- Model IDs actually used versus the `openai/gpt-oss-20b` string the frontend sends
- Token caps, temperature, stop conditions
- Rate limiting: key, window, limit, response code
- Auth model on the Worker itself (none / shared secret / signed request)
- Logging fields and retention; whether bodies or prompts are stored
- Secret **names** and which provider each belongs to
- Error taxonomy returned on total failure
- Whether any retrieval or web search happens per request

### 20.3 Safety rules for the inspection

1. Never request, print, paste or screenshot secret **values**. Names only.
2. Never use an account or token that can deploy or edit.
3. Do not change routes, bindings, env vars, compatibility dates, rate limits or provider toggles.
4. Do not rotate keys. Do not disable a provider in production "to test failover".
5. Use a staging Worker if one exists; otherwise inspect production read-only with one synthetic request.
6. Do not export logs containing user payloads; redact before sharing.
7. Do not probe for vulnerabilities or attempt to bypass rate limits.
8. Record findings in a separate `WORKER_INSPECTION_NOTES.md` (not created in Stage 1.1) and keep infrastructure detail out of the public repo.

### 20.4 If access is refused

Acceptable fallback without source: black-box contract verification from a staging frontend against an approved test account, plus read-only provider usage dashboards. **[RECOMMENDED]** Phase 3 then ships with client-side limits and treats the Worker contract as unverified in the risk register — not silently assumed.

### 20.5 Explicitly out of scope

No Worker code change, no config change, no secret handling, no deployment in Stage 1.1.

---

## 21. Consolidated decision proposal (Stage 1.3) — rulings recorded (Stage 1.4)

> **Status: PROPOSED — NOT APPROVED.** This section restates D1–D32 with the revised recommendations supplied for Stage 1.3, adds D33–D41, resolves the identified conflicts, and defines what must be tested. It does not delete Section 19, which remains the record of the original proposal.
>
> **Stage 1.4 (2026-12-14):** five product-owner rulings were received and are recorded in 21.7 — D31 (eligibility scope), D27 (hard deletion and audit), D8/D9 (null identifiers), D7 (minimal snapshots), D30 (migration authority). They constrain the design; they do **not** approve implementation. No code, schema, Worker setting, or data was changed.

### 21.1 What changed from Section 19

| Decision | Section 19 said | Stage 1.3 proposal | Why it changed |
| --- | --- | --- | --- |
| D8 | Stamp five versions, all `not null` | Stamp **only genuine identifiers**; `null` where the value is not yet knowable | `library_version` and an engine version do not exist in the codebase yet; a fabricated stamp is worse than a null |
| D9 | Store provider/model unconditionally | Store provenance always; store **provider/model only when the Worker actually reports them** | The Worker contract is unverified (Section 20) |
| D27 | Account-only deletion | **Individual, user-authorised routine deletion permitted**, with no routine editing; account deletion preserved | The earlier position protected history at the cost of user control |
| D31 | Ship unreviewed content with a label | **Keep unreviewed expert techniques out of approved AI context entirely** until review | Stronger, and consistent with the Stage 1.1 exclusions |
| D12 | Deny UPDATE/DELETE for `authenticated` | Deny ordinary UPDATE; allow DELETE **only** through one authorised function | Reconciles D12 with the revised D27 |
| D33–D41 | Implicit requirements in Sections 6, 8, 12, 14 | Explicit numbered decisions | The Stage 1.2 review identified the coverage gap |

> **Stage 1.4 supersedes three rows above.** D31 is now the eight-plus-reviewed rule (21.7, ruling 1), not "exclude all unreviewed"; D27 adds the no-hash tombstone and account-deletion audit removal (ruling 2); D7 is narrowed to minimal snapshots with an explicit prohibition on images, video and raw landmarks (ruling 4).

### 21.2 Revised D1–D32

| ID | Revised decision | Change | Migration | Closure depends on |
| --- | --- | --- | --- | --- |
| D1 | Dedicated `routines` table is the canonical store | None | Yes | — |
| D2 | Routine payloads are immutable at the database level (trigger rejects UPDATE) | None | Yes | Staging test |
| D3 | `unique (user_id, client_routine_id)` | None | Yes | — |
| D4 | Nullable `scan_session_id` FK with `ON DELETE SET NULL` | None | Yes | — |
| D5 | `supersedes_routine_id` lineage from the first migration | None | Yes | — |
| D6 | Store the complete sanitised routine JSON, not IDs alone | None | Yes | — |
| D7 | Store only the **minimal** survey and measurement snapshots needed to explain historical generation; no unnecessary profile or scan-history duplication; never images, video or raw landmarks | **Ruled 1.4** | Yes | Exact minimal field list (21.8) |
| D8 | Version-stamp using genuine identifiers only; **null is accepted** for unknown values; `provenance_source` plus explicit verification status; never invent an identifier | **Ruled 1.4** | Yes | Worker inspection remains mandatory before the provenance contract is final |
| D9 | Provenance always; provider/model only when verified; null accepted; never invented | **Ruled 1.4** | Yes | Worker inspection (provenance contract) |
| D10 | SHA-256 integrity hash of canonical JSON | None | Yes | — |
| D11 | Owner-only RLS on `routines` and children | None | Yes | — |
| D12 | Deny ordinary UPDATE; deletion only via one authorised function | **Clarified** | Yes | Staging test |
| D13 | Validate parent ownership on every child insert | None | Yes | — |
| D14 | No anonymous access to any routine table | None | Yes | — |
| D15 | Service-role credentials never in frontend code | None | No | — |
| D16 | One check-in per routine per day | None | Yes | — |
| D17 | `completed` / `partial` / `skipped` | None | Yes | — |
| D18 | Discomfort boolean + optional note ≤500 chars | None | Yes | Professional review of wording |
| D19 | Same-day edit, then freeze | None | No | — |
| D20 | Backfill today and yesterday only | None | No | — |
| D21 | No personal routine/check-in content in analytics | None | No | — |
| D22 | Follow-up window days 18–21 | None | No | Professional review of window |
| D23 | One follow-up per routine (`unique (routine_id)`) | None | Yes | — |
| D24 | Three neutral follow-up questions | None | No | Professional review of wording |
| D25 | Second scan optional | None | No | — |
| D26 | Local, opt-in reminders only | None | No | — |
| D27 | Hard deletion of routine content through an authorised, ownership-verified process; **minimal non-content audit record**; **no routine content hashes in deletion tombstones by default**; account deletion removes personal and identifiable audit data | **Ruled 1.4** | Yes | Staging test |
| D28 | Migration file `202612150001_routines.sql` | None | No | — |
| D29 | No synthetic backfill | None | No | — |
| D30 | OpenCode prepares migrations and staging tests; **two separate test accounts** for RLS validation; production migration requires explicit product-owner approval; passing staging does **not** authorise production | **Ruled 1.4** | No | Execution still pending |
| D31 | The existing eight library entries remain AI-eligible subject to existing safety and validation checks; **new expert-derived techniques stay outside approved AI context until qualified review**; unsupported and unsafe techniques remain prohibited | **Ruled 1.4** | No | Reviewer still unidentified; the expert/general boundary must be encoded in the library |
| D32 | Retain `routine_snapshot` for compatibility; stop writing it | None | No | — |

### 21.3 New decisions D33–D41

| ID | Decision | Rationale | Enforcement point | Closure depends on |
| --- | --- | --- | --- | --- |
| D33 | The model may only retrieve and select from the **approved** expert library; excluded or unreviewed entries never enter the prompt | Prevents the model from introducing unsafe technique vocabulary (Section 17) | Library filter before request; Worker allowlist; `sanitizeRoutine` after | **Ruled by D31:** eligible = the eight existing entries plus any reviewed entry; expert-derived unreviewed content excluded |
| D34 | The model returns **technique IDs and ordering**, never authoritative instructions, durations, contraindications or citations | Removes the hallucinated-instruction failure class; library text is authoritative | Prompt contract (Section 8.2) + sanitizer rebuild | — |
| D35 | The backend retrieves library entries and validates the response before anything is persisted | A compromised client must not be able to widen its own allowlist | Worker schema/ID validation; client re-validation | Worker inspection |
| D36 | Preserve the existing Groq → OpenRouter → Gemini fallback; no reordering or fourth provider without a decision | The chain is the only cost/latency resilience we have | Worker configuration | Verification, not approval |
| D37 | No uncontrolled live web search per generation | Cost, latency, and unverifiable sources entering a safety-sensitive answer | Prompt + Worker egress policy | — |
| D38 | Caching is keyed on non-PII inputs plus version identifiers, TTL-bounded, and never shared across users | Cuts cost on reload without leaking one user's plan to another | Worker KV/cache layer | Worker inspection (cache capability) |
| D39 | Generation happens only on explicit user action; no regeneration on page load | Stops silent plan changes and reload-driven spend | Results client | — |
| D40 | Claims-lint and safety validation are **release gates**, not advisory checks | Prevents prohibited language from shipping through any path | CI script + runtime strip | Professional review of rule content |
| D41 | Never persist an unvalidated, partial or unsafe routine; on failure, fall back or persist nothing with a clear error | Prevents a broken generation from becoming permanent history | Persistence path + fallback validation | Worker error taxonomy |

### 21.4 Conflict resolution

#### C1 — Individual routine deletion versus immutable history

These are not opposites once "immutable" is defined precisely.

- **Immutability** means the payload cannot be **mutated in place**. No UPDATE of `routine`, `routine_hash`, snapshots or version fields.
- **Deletion** is a **lifecycle event**, not a mutation.

**[RULED — Stage 1.4]** A single authorised function, `delete_own_routine(target uuid)`, `security definer`, which (1) requires an authenticated caller, (2) verifies ownership, (3) writes a **minimal non-content audit record**, then (4) **hard-deletes** the routine content. Child rows cascade. No direct DELETE policy is granted to `authenticated`.

Consequences to accept explicitly:

- History is preserved **as a record of events only** — not as a copy of personal content, and not as a content hash.
- The audit record cannot prove *which* payload existed, only that a routine was created or deleted, by whom, and when.
- Once deleted, the routine and its comparison context are gone; the dashboard must handle a missing routine without error.
- Deletion is irreversible by design; the UI must confirm once.

**[LIMIT — not a guarantee]** This prevents ordinary application-level mutation and enforces owner-only deletion. It does **not** protect against a database superuser, a service-role actor, or a compromised Supabase project. The plan must not claim tamper-proofing beyond that boundary.

#### C2 — Audit integrity without blocking user deletion

**[RULED — Stage 1.4]** An append-only `routine_audit_events` table with **no routine content and no content hash by default**:

| Column | Purpose |
| --- | --- |
| `id` | Event identity |
| `user_id` | Owner; `ON DELETE CASCADE` from `auth.users`, so account deletion removes it |
| `routine_id` | Nullable; `REFERENCES routines(id) ON DELETE SET NULL`. Nulled by routine deletion, so no permanent linkage survives |
| `action` | `created` / `deleted_by_owner` / `superseded` |
| `created_at` | Timestamp |

Rules: insert only through the authorised functions; no UPDATE or DELETE policy for `authenticated`; an owner may read their own events.

What this buys: proof that a routine event occurred, for which account, and when — nothing about its content. What it explicitly gives up: payload identity, content recovery, and any claim of tamper-evidence. `D10`'s SHA-256 remains on the **live** routine row only; it is never copied into a tombstone. The phrase "by default" leaves room for a future, separately approved incident process; it is not designed or authorised here.

Account deletion therefore removes: routines, check-ins, follow-ups, and the audit rows themselves, because `user_id` cascades.

#### C3 — Which version identifiers are knowable where

**[VERIFIED] Current codebase:**

- `MEASUREMENT_VERSION = "3.1.0"` — `guided-scan.mjs:22`, frontend.
- `SCAN_SCHEMA_VERSION` — `scan-store.mjs`, frontend, currently `1.0.0`.
- `algorithmVersion` — present on scan rows.
- **No library or engine version constant exists** in `exercise-engine.mjs`. It is proposed for Phase 2, not yet real.

| Identifier | Known by | Status after the Stage 1.4 ruling |
| --- | --- | --- |
| `measurement_version` | Frontend | Real today |
| `scan_schema_version` | Frontend | Real today |
| `algorithm_version` | Frontend (from scan) | Real today |
| `library_version` | Frontend | **Does not exist yet** — null until Phase 2 |
| `engine_version` | Frontend | **Does not exist yet** — null until Phase 2 |
| `contract_version` | Frontend (sent) | Real when the contract ships |
| `prompt_version` | Worker | **Unknown** until inspection |
| `provider`, `model_name` | Worker | **Unknown** until inspection |

**[RULED — Stage 1.4]** `null` is accepted for any identifier that is not genuinely known. A `provenance_source` field (`worker_reported` / `client_only` / `unknown`) plus an explicit verification status must accompany it. Provider, model, prompt and engine identifiers must **never** be invented to fill a gap.

**[CONSEQUENCE]** `prompt_version`, `provider`, `model_name` and `worker_contract_version` are nullable. The UI must render "provider not verified" rather than guessing a model name. The difference between "we do not know" and "we guess" becomes a stored state, not a rendering detail.

**[STILL BINDING]** The ruling accepts `null` as an honest fallback; it does **not** retire Section 20. Worker inspection remains mandatory before the provenance contract is finalised, because a contract written against guesses would encode those guesses into the schema.

#### C4 — How parent and child RLS policies compose

RLS on a child row alone is insufficient: a client could reference another user's `routine_id`. Three layers are required.

1. **Child policy** — `user_id = auth.uid()` **and** parent ownership.
2. **Parent ownership helper** — `security definer`, `stable`, empty `search_path`, execute revoked from `anon`:

```sql
create or replace function public.owns_routine(target uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.routines r
    where r.id = target and r.user_id = auth.uid()
  );
$$;
```

3. **Insert check** — `with check (user_id = auth.uid() and public.owns_routine(routine_id))`.

Recursion hazard: a policy on `routines` that itself queries `routines` can loop. Keep the helper `security definer` so it bypasses RLS internally, and never write a `routines` policy that subqueries `routines` under RLS.

Deletion: children cascade from the parent. Audit events do **not** cascade from routine deletion — per the D27 ruling, `routine_audit_events.routine_id` is `REFERENCES routines(id) ON DELETE SET NULL`, so the event survives while its link to the deleted routine is erased. Audit events **do** cascade from `auth.users`, because account deletion must remove identifiable audit information.

**[LIMIT]** The helper answers one question only: "does the caller own this routine?" It checks existence and ownership together, so possessing another user's routine ID grants nothing. It is not an authorisation framework, and any future child table must reuse the helper rather than writing its own inline subquery.

#### C5 — Follow-ups associated with immutable routines

- `routine_followups.routine_id` → `routines(id) ON DELETE CASCADE`. If the owner deletes the routine, the follow-up is personal data and must go too.
- `unique (routine_id)` still holds: one follow-up per routine, even across retries.
- `followup_scan_session_id` → `ON DELETE SET NULL`, so deleting a scan does not erase the follow-up.
- Deleting a routine therefore removes its follow-up and its comparison context. The minimal audit record preserves that a routine event occurred — not the answers, and not the payload.

**[LIMIT]** A follow-up is not a "version" of the routine; it must never be used to mutate the routine payload. It is a separate record with its own timestamp.

#### C6 — Retries: duplicate routines and duplicate reminders

**Routines.** The client generates `client_routine_id` once per generation attempt and reuses it on every retry. `unique (user_id, client_routine_id)` plus an insert-then-resolve-existing path (the pattern already used by `saveScan`) makes retries idempotent. An **intentional** regeneration uses a **new** ID and sets `supersedes_routine_id`.

**Follow-ups.** `unique (routine_id)` makes a retried submission resolve to the existing row.

**Reminders.** In the local-only model (D26) there is no server scheduler, so "duplicate reminders" can only occur on-device or across a user's devices:

- On-device: a deterministic key such as `debloatReminder:<routineId>:<day>` prevents double-scheduling within one browser.
- Across devices: each device schedules independently. **This is a known limitation, not solved by the current design.** Solving it requires server-side scheduling, which D26 defers.
- The plan must not claim exactly-once reminder delivery in the local model.

**Two tabs.** Two simultaneous submissions with the same `client_routine_id` resolve to one row; two different IDs produce two rows and a lineage link. The UI should disable the button while a request is in flight, but correctness must not depend on it.

### 21.5 SQL and integration test obligations

These are the designs that **cannot** be trusted without executed tests. None have been run; none may be run as part of Stage 1.4 planning.

| # | Test | Type |
| --- | --- | --- |
| T1 | UPDATE on `routines` raises | SQL |
| T2 | Duplicate `(user_id, client_routine_id)` resolves to one row | SQL / integration |
| T3 | Concurrent double-submit produces one routine | Integration |
| T4 | User A cannot select, insert or infer User B's routines | SQL (two roles) |
| T5 | Child insert referencing another user's routine fails | SQL |
| T6 | `delete_own_routine` deletes only the caller's row and writes one audit event | SQL |
| T7 | Non-owner call to `delete_own_routine` fails | SQL |
| T8 | Routine deletion hard-deletes the payload, cascades check-ins and follow-ups, and leaves exactly one audit row with `routine_id` set to `null` | SQL |
| T9 | Account deletion removes routines, check-ins, follow-ups **and the audit rows** (they cascade from `auth.users`) | SQL |
| T10 | `unique (routine_id)` on follow-ups holds under retry | SQL |
| T11 | Scan deletion sets `scan_session_id` null without deleting the routine | SQL |
| T12 | Migration is idempotent (run twice) | SQL |
| T13 | Export includes routines and survives round-trip | Integration |
| T14 | Failure path persists nothing (D41) | Integration |
| T15 | Cache never returns another user's routine (D38) | Integration |
| T16 | Claims lint fails the build on a seeded violation (D40) | CI |
| T17 | The audit table has no content column and no hash column; a schema assertion fails if either is added without a decision | SQL (schema assertion) |
| T18 | No code path writes `routine_snapshot` for a new routine (D32), and existing null values are untouched | Integration |
| T19 | Both RLS suites run as **two distinct authenticated test accounts**; a single-account run is recorded as insufficient (D30) | Process + SQL |
| T20 | A routine row cannot be created with a provider/model/prompt value the Worker did not report (D8/D9) | Integration |

### 21.6 Approval status after the Stage 1.4 rulings

Buckets record **dependency and status**, not authorisation. A "ruled" decision has a settled policy but **no implementation approval**; code, migrations and Worker changes remain unauthorised. Tests that must precede merge are in 21.5. A decision can appear in more than one bucket; its first appearance is primary.

**A. Policy settled by ruling — implementation still not authorised (7)**

| ID | What the ruling settled | Still open before implementation |
| --- | --- | --- |
| D7 | Minimal survey/measurement snapshots only; no unnecessary profile or scan-history duplication; never images, video or raw landmarks | The exact minimal field list (Q1) |
| D8 | `null` accepted for unknown identifiers; `provenance_source` plus verification status; never invent | The Worker provenance contract |
| D9 | Same as D8, applied to provider/model | Worker reports them, or the columns stay null |
| D27 | Hard delete via an ownership-verified process; minimal non-content audit; no content hashes by default; account deletion removes personal and identifiable audit data | Staging tests T6–T9, T17 |
| D30 | OpenCode prepares migrations and staging tests; two separate accounts for RLS; production needs explicit product-owner approval; staging does not authorise production | Execution only — the policy is settled |
| D31 | Eight existing entries stay AI-eligible subject to existing safety and validation; new expert-derived techniques excluded until qualified review; unsupported and unsafe prohibited | Reviewer identity; the flag that separates the two populations (Q2) |
| D33 | "Approved library" now means the D31 scope | The filter must be encoded in the request path, not only in prose |

**B. Awaiting approval — no ruling required (26)**

D1, D3, D4, D5, D6, D10, D11, D13, D14, D15, D16, D17, D19, D20, D21, D23, D25, D26, D28, D29, D32, D34, D36, D37, D39, D40.

**C. Remaining Cloudflare Worker dependency (5)**

- D8, D9 — null semantics are ruled; the contract itself is still unverified.
- D35 — what validation the Worker already performs.
- D38 — whether a cache/KV binding exists, and how it is keyed.
- D41 — the Worker's error taxonomy.

**D. Remaining professional-review dependency (4)**

- D31 — the gate; scope is ruled, the reviewer is not identified.
- D18 — what is said and offered when a user reports discomfort.
- D22 — whether an 18–21 day follow-up window is sensible.
- D24 — neutral question wording.

**E. Staging-only validation (D30 ruling)**

- D2, D12, D27 are settled in policy but untrusted until T1, T6–T9 and T17 execute on staging.
- D3, D11, D13, D14, D23 are approvable but must pass T2–T5 and T10–T12 before merge.
- Two separate authenticated accounts are mandatory (T19); a single-account run does not satisfy D30.
- Green staging results authorise nothing beyond merge review; production is a separate, explicit approval.

### 21.7 Rulings received (Stage 1.4)

Each is a planning ruling only. None approves implementation.

| # | Ruling | Effect on the plan |
| --- | --- | --- |
| 1 | **D31** — the existing eight exercise-library entries remain eligible for AI generation subject to existing safety and validation checks; new expert-derived techniques remain excluded from approved AI context until qualified review; unsupported and unsafe techniques remain prohibited | Closes the earlier D31 scope question in favour of option (a). Expert review becomes a content milestone, not a blocker for the eight. Requires a machine-checkable origin/eligibility flag. |
| 2 | **D27** — hard deletion of routine content through an authorised ownership-verified process; minimal non-content deletion audit record; no routine content hashes in deletion tombstones by default; account deletion removes associated personal records and identifiable audit information | Replaces the hash-bearing tombstone of Stage 1.3. The audit row carries event, owner and time only; `routine_id` nulls on delete; `user_id` cascades on account deletion. |
| 3 | **D8/D9** — accept null for unknown version and provenance identifiers; use `provenance_source` and explicit verification status; never invent provider, model, prompt or engine identifiers; Worker inspection remains mandatory before finalising the provenance contract | Nullability is now policy, and T20 prevents invented values being backfilled silently. |
| 4 | **D7** — store minimal survey and measurement snapshots required to explain historical routine generation; do not duplicate unnecessary profile or scan-history data; never store camera images, video or raw facial landmarks | Narrows D7 from the Stage 1.3 wording. The field list becomes a required artefact before any migration is authored. |
| 5 | **D30** — OpenCode prepares migrations and staging tests; two separate test accounts for RLS validation; production migration requires explicit product-owner approval; passing staging tests does not authorise production | Fixes the process gate and names the two-account requirement. |

### 21.8 Decision summary

**Rulings received:** 5 of 5 requested — D31, D27, D8/D9, D7, D30. No decision is approved for implementation.

**Remaining Worker-dependent decisions (5):** D8, D9 (contract only), D35, D38, D41. All require the Section 20 access path; none can be closed by reading the frontend.

**Remaining professional-review decisions (4):** D31 (reviewer), D18, D22, D24. No reviewer is identified, and none will be named speculatively.

**Staging-only validation requirements:**

1. D2, D12, D27 — via T1, T6–T9, T17.
2. D3, D11, D13, D14, D23 — via T2–T5, T10–T12 before merge.
3. Two distinct authenticated accounts for every RLS test (T19).
4. Staging success does not authorise the production migration.

**Outstanding questions (unanswered, not assumed):**

- **Q1 — minimal D7 field list.** Which survey fields and which measurements are required to explain a generation, and which are optional? A written list is needed before the migration is authored.
- **Q2 — what marks an entry as expert-derived.** An `origin` column, a static allowlist, or a build-time check? Without a mechanical marker, D31 cannot be enforced.
- **Q3 — audit retention after routine deletion.** Kept until account deletion, as ruled, or time-limited? The ruling permits keeping; it does not require keeping indefinitely.
- **Q4 — whether any exception permits content hashes in tombstones.** The ruling says "by default"; no exception process is defined, and none is designed here.
- **Q5 — who provides Worker source/config access, and by when.**
- **Q6 — reviewer identity and scope**, including whether review covers the D18/D22/D24 wording as well as technique safety.
- **Q7 — the `duration_days` bound (1–14) in D1** has no recorded rationale; confirm it is a product choice pending review.

### 21.9 Status

**No decision is approved for implementation.** Five policy rulings are recorded; D1–D41 otherwise remain proposals. No reviewer is named. No Worker access has been granted. No migration file exists. No test has been executed. No application code, schema, Worker setting or user data was changed in Stage 1.4.

---

## 22. Stage 1.5 — outstanding decision analysis and Worker inspection readiness

> **Status: READ-ONLY ANALYSIS — NOTHING APPROVED.** This section analyses the seven questions left open in Section 21.8, proposes defaults, and records new verified findings. The Stage 1.4 rulings are unchanged. No code, schema, migration, Supabase object, Cloudflare setting or user data was touched. No test was executed for this section; every test statement below describes an obligation, not a result.

### 22.1 What was inspected

| Area | Files / sources read | Method |
| --- | --- | --- |
| Exercise library and ranking | `exercise-engine.mjs`, generated `exercise-engine.js` | Full read |
| Scan persistence | `scan-store.mjs`, `supabase/migrations/202612130001_init.sql` | Full read |
| Measurement production | `guided-scan.mjs`, `facial-analysis.mjs` | Targeted read (measurement and classification functions) |
| AI request paths | `app.js` (`generateRoutine`), `results.html` (`askCurator`) | Targeted read |
| Survey inputs | `survey.html`, `app.js` (`initSurvey`) | Full field inventory |
| Account surfaces | `account.js`, `privacy.html` | Targeted read |
| Tests and CI | `tests.mjs`, `coach-tests.mjs`, `supabase/tests/rls_isolation.sql`, `.github/workflows/pages.yml` | Read |
| Prior findings | `COACH_AUDIT.md`, Sections 1–21 of this report | Read |
| Worker | Repository search for `wrangler`, provider names, Worker URL | Search only — **no Worker access** |

Not inspected, and not claimed: the Worker's runtime source, its deployed version, Supabase project settings, provider dashboards, live user data, browser behaviour.

### 22.2 New verified findings (F1–F14)

These are facts established from the repository in this stage. They matter because three of the seven questions cannot be answered correctly without them.

| ID | Finding | Evidence | Bearing |
| --- | --- | --- | --- |
| F1 | Both AI paths POST to `https://debloat.fiokidahainiko.workers.dev/` with `Content-Type: application/json` and **no `Authorization`, cookie or signature header** | `app.js:474`, `results.html:441` | Q5; D35; the endpoint is callable by anyone who has the URL |
| F2 | The **client supplies** `model: "openai/gpt-oss-20b"` in the request body | `app.js:480`, `results.html:445` | Q5; D8/D9; the visible model string is a client hint, not proof of routing |
| F3 | The two AI paths use **different contracts**: `app.js` sends the full library (including `steps`, `safety`, `contraindications`) and accepts free-text exercise fields; `results.html` sends a reduced projection and requests `exerciseId` only | `app.js:433–471`, `results.html:427–450` | D34; Q2; two divergent prompt contracts must converge before any contract version is meaningful |
| F4 | No Worker source, `wrangler.toml`/`.jsonc`, `.dev.vars`, deployment list or Worker test exists in the repository; only the URL appears | Directory listing; repository search | Q5; the Worker cannot be located from the repo |
| F5 | All eight library entries carry `reviewStatus: "awaiting qualified review"`; there is **no field** distinguishing them from future expert-derived entries | `exercise-engine.mjs:4–11` | Q2; a `reviewStatus`-only rule would block all eight, contradicting ruling D31 |
| F6 | No `library_version` or `engine_version` constant exists in either engine build | Search over `exercise-engine.mjs`/`.js` | D8; those stamps must stay `null` until Phase 2 |
| F7 | `routine_snapshot` is **never populated** by any current writer: `buildScanRow` maps `scan.routineSnapshot \|\| null` and nothing sets that property | `scan-store.mjs:83`; repository search | D32; "stop writing it" is already true in practice |
| F8 | The Section 7.2 schema predates the rulings: it declares `prompt_version`, `engine_version`, `library_version` and `routine_hash` as `not null`, and has no `provenance_source` or verification status | Section 7.2 | D8/D9; the future migration must not be cut from that draft |
| F9 | `routine_checkins.checkin_day` is constrained to 1–21 while `routines.duration_days` is 1–14; nothing ties a check-in day to the routine's actual length | Section 7.2 | Q7; a 7-day routine can accept day-20 check-ins |
| F10 | `buildFallbackRoutine` sets `days.length = clamp(weeklyFrequency, 1, 7)` — "weekly frequency" currently means **total programme days**, not days per week | `exercise-engine.mjs:110` | Q7; the AI prompt permits "shorter or longer than 21", so the two paths disagree on what a day count means |
| F11 | No CI test job exists. `.github/workflows/pages.yml` only deploys; there is no `package.json`, and tests are run manually with `node --test` | Workflow file; directory listing | D40; a "release gate" has no mechanism today |
| F12 | `supabase/tests/rls_isolation.sql` already seeds **two** distinct auth users inside a rolled-back transaction and asserts isolation | Test file | D30/T19; a usable template for two-account RLS validation exists |
| F13 | `sanitizeRoutine` rebuilds exercises from the library, but preserves AI-authored `programTitle`, `summary`, `focus` and `duration` strings unchanged | `exercise-engine.mjs:149–155` | D40/D41; free text survives validation and can still carry a prohibited claim |
| F14 | `validateRoutinePayload` is exported and unit-tested but **never called** by either AI path; both call `sanitizeRoutine` only | `facial-analysis.mjs:128`; call sites | D41; one of the two intended validators is dead code in the live path |

---

### 22.3 Q1 — the minimal D7 field inventory

**Why it matters.** D7 is the ruling that decides what a stored routine can explain about itself years later. Too little and a routine becomes an unexplained artefact; too much and the routine table silently becomes a second scan-history store with a wider retention surface. Ruling 4 already fixed the boundaries (minimal, no images, no video, no raw landmarks). What remains is the field list.

**What the repository can answer.** The engine is deterministic about which inputs affect selection, so "required to explain" is testable rather than a matter of taste:

- `normalizeProfile` reads 14 keys, but ranking uses only `primaryGoal`, `secondaryGoal`, `targetAreas`, `exercisePreferences` (relevance), `preferredIntensity` (intensity), `comfortRestrictions` (exclusion), `dailyTime` (limit) and `weeklyFrequency` (day count).
- `expectedOutcome`, `previousRoutineExperience`, `sleepPattern`, `hydrationPattern`, `saltyMealFrequency` and `appearancePattern` are **never used by ranking**, and four of them are never collected by `survey.html`.
- `targetShape` is only a fallback for `targetAreas`.
- History affects selection through exactly three keys: `discomfortExerciseIds`, `tooDifficult`, `requestedFocus`.
- Scan influence is limited to what `app.js` forwards: version, repeatability level, classification, six ratios, six asymmetry zone percentages, limitations.

#### A. Required survey snapshot (8 fields)

| Field | Why it must be stored | Used by |
| --- | --- | --- |
| `primaryGoal` | Primary relevance driver; also the summary sentence | `relevanceScore`, `buildFallbackRoutine` |
| `secondaryGoal` | Secondary relevance driver **and** restriction text | `relevanceScore`, `blocked` |
| `targetAreas` | Area matching and zone selection | `relevanceScore` |
| `preferredIntensity` | Difficulty ranking | `intensityScore` |
| `dailyTime` | Programme length cap | `selectExercises`, `buildFallbackRoutine` |
| `weeklyFrequency` | Number of days produced | `buildFallbackRoutine` |
| `comfortRestrictions` | Safety exclusions — the single most important explanation field | `blocked`, safety notes |
| `exercisePreferences` | Relevance tie-breaking | `relevanceScore` |

**[RECOMMENDED] Optional, include only if collected:** `targetShape` (fallback for `targetAreas`; store the resolved value only) and `expectedOutcome` (display-only). Both are enums, so cost is negligible; neither is needed to reproduce selection.

#### B. Required measurement snapshot

| Field | Why | Source |
| --- | --- | --- |
| `measurement_version` | Without it, ratios are meaningless | `MEASUREMENT_VERSION` |
| `scan_schema_version` | Distinguishes stored formats | `SCAN_SCHEMA_VERSION` |
| `validation_status` | Only `valid` scans may have influenced generation | scan row |
| `ratios` (6 keys) | The only geometry forwarded to the model | `guided-scan.mjs:725–732` |
| `asymmetry_zone_percent` (6 zones) | The only asymmetry forwarded, already normalised | `guided-scan.mjs:710–713` |
| `classification` (`label`, `tendency`, `width_pattern`) | Describes the shape context; `confidence` optional | `classifyFacialShapeGeometry` |
| `repeatability_level` | Distinguishes "measured cleanly" from "measured poorly" | `repeatability` |
| `limitations` | Required so old routines keep their caveats | scan row |

**Explicitly not required:** absolute pixel measurements (`cheekWidth`, `jawWidth`, `faceLength`, …). They are scale-dependent, are not forwarded to the model, and cannot be compared across devices. `scan_session_id` plus `measurement_version` is sufficient provenance; the full scan row already holds the absolute values.

#### C. Version and provenance metadata

| Field | Today | Ruling behaviour |
| --- | --- | --- |
| `measurement_version` | Real (`3.1.0`) | Stored |
| `scan_schema_version` | Real (`1.0.0`) | Stored |
| `contract_version` | Real once the contract ships | Stored |
| `library_version` | **Does not exist** (F6) | `null` until Phase 2 |
| `engine_version` | **Does not exist** (F6) | `null` until Phase 2 |
| `prompt_version` | Worker-only | `null` until inspection |
| `provider`, `model_name` | Worker-only, client hint only (F2) | `null` unless reported |
| `provenance_source` | New | `worker_reported` / `client_only` / `unknown` |
| `verification_status` | New | `verified` / `unverified` / `not_applicable` |
| `generation_source` | New | `ai` / `fallback` / `import` |

#### D. Fields that must not be copied

| Field | Reason |
| --- | --- |
| `sleepPattern`, `hydrationPattern`, `saltyMealFrequency`, `appearancePattern` | Never collected; always engine defaults. Copying them would fabricate answers |
| `expectedOutcome`, `previousRoutineExperience` | Not used by ranking; defaults only |
| `display_name`, email, account metadata | Identifying, irrelevant to generation |
| `camera_metadata`, `capture_stages`, `frame_statistics`, `capture_quality`, `diagnostics` | Device and quality telemetry; duplication of scan rows with no explanatory value |
| `result_snapshot` | A second copy of the scan; exactly the duplication D7 forbids |
| Absolute `measurements` object | Scale-dependent; not used by selection |
| `ownerUserId`, `cloudSave`, `cloudDiagnostic` | Local bookkeeping |
| Any image, video, frame, matrix or raw landmark array | Prohibited by ruling 4 and by `REMOVED_KEYS` |

#### Proposed shape (illustrative — not a migration)

```json
{
  "survey": {
    "primary_goal": "Defined Jawline",
    "secondary_goal": "Jaw Tension",
    "target_areas": "Jawline & jaw tension",
    "preferred_intensity": "Gentle",
    "daily_time_minutes": 5,
    "weekly_frequency": 4,
    "comfort_restrictions": "None",
    "exercise_preferences": "Guided movement"
  },
  "measurement": {
    "measurement_version": "3.1.0",
    "scan_schema_version": "1.0.0",
    "validation_status": "valid",
    "ratios": { "faceLengthToCheekWidth": 0.0, "jawToCheekWidth": 0.0, "upperFaceToCheekWidth": 0.0, "jawToLowerFaceHeight": 0.0, "eyeToCheekWidth": 0.0, "mouthToCheekWidth": 0.0 },
    "asymmetry_zone_percent": { "eyes": 0.0, "nose": 0.0, "mouth": 0.0, "jaw": 0.0, "brows": null, "cheeks": 0.0 },
    "classification": { "label": "...", "tendency": "...", "width_pattern": "..." },
    "repeatability_level": "...",
    "limitations": []
  },
  "history": { "discomfort_exercise_ids": [], "too_difficult": [], "requested_focus": null }
}
```

**Estimated size:** 1.5–2 KB per routine, against the multi-KB full scan row it references.

**[RECOMMENDED consequences for the future migration]** Replace Section 7.2's four snapshot columns (`survey_snapshot`, `measurements_snapshot`, `profile_snapshot`, `history_snapshot`) with three genuinely distinct ones: `survey_snapshot`, `measurement_snapshot`, `history_snapshot`. `profile_snapshot` has no separate content under D7 and should not exist.

**[OPEN]** Whether `repeatability_level` and `classification.label` are explanatory enough to justify keeping, or whether only `ratios` and `tendency` should survive. This is Q1's remaining decision.

---

### 22.4 Q2 — distinguishing expert-derived techniques from the existing eight

**Why it matters.** Ruling D31 grants eligibility to eight named entries and withholds it from everything expert-derived and unreviewed. Today **no field separates them** (F5): every entry reads `awaiting qualified review`, including the eight. A rule written against `reviewStatus` alone would disable routine generation entirely, which is not what was ruled.

**What the repository can answer.** The library is a frozen array of 8 objects with a stable `id`, and `sanitizeRoutine` already rebuilds every exercise from that array by ID. So the enforcement point exists; only the classification metadata is missing.

#### Proposed classification (two fields, one pure function)

| Field | Values | May change after creation |
| --- | --- | --- |
| `origin` | `existing-library` · `expert-derived` | **No** — it records provenance, not status |
| `reviewStatus` | `draft` · `awaiting qualified review` · `approved` · `rejected` · `prohibited` | Yes, with `reviewedBy`/`reviewedAt` |
| `reviewedBy`, `reviewedAt`, `reviewScope` | Reviewer identity and scope, or `null` | Set once at sign-off |

`reviewStatus` extends the existing string rather than replacing it, so `sanitizeRoutine` and the coach tests keep working during the change.

```js
// Proposed, not implemented. Derived, never stored, so it cannot drift.
export function isGenerationEligible(entry) {
  if (entry.reviewStatus === "prohibited" || entry.reviewStatus === "rejected") return false;
  if (entry.origin === "existing-library") return true;           // D31 ruling 1
  return entry.reviewStatus === "approved"
    && Boolean(entry.reviewedBy)
    && Boolean(entry.reviewedAt);
}
```

#### Required states, mapped to the five categories

| Required category | Represented as | AI-eligible |
| --- | --- | --- |
| The eight existing entries | `origin: "existing-library"`, `reviewStatus: "awaiting qualified review"` | **Yes**, subject to existing safety filters |
| Newly researched expert-derived | `origin: "expert-derived"`, `reviewStatus: "draft"` | No |
| Awaiting professional review | `origin: "expert-derived"`, `reviewStatus: "awaiting qualified review"` | No |
| Approved | `origin: "expert-derived"`, `reviewStatus: "approved"` + `reviewedBy` + `reviewedAt` | Yes |
| Rejected or prohibited | `reviewStatus: "rejected"` / `"prohibited"` | No, permanently; `prohibited` also fails the claims lint |

#### How the AI is prevented from retrieving or recommending unapproved entries

Four layers, each independently testable:

1. **Build-time invariant.** A test asserts `library.filter(isGenerationEligible).map(e => e.id)` equals a checked-in expected list. Adding an expert-derived entry without classification fails the build rather than silently widening the prompt. Today the expected list must be exactly the eight IDs.
2. **Request construction.** The prompt receives only eligible IDs (and, at most, names). No instructions, no steps, no contraindications for ineligible entries — they simply do not exist in the request. This is D33 and D34 together.
3. **Response validation.** Returned IDs are filtered against the same eligible set, so an invented or tampered ID is dropped. `sanitizeRoutine` already does this from the library, not from the request.
4. **Server-side narrowing (pending).** After inspection, the Worker should hold its own eligible set and reject responses outside it (D35). Until then, layers 1–3 are client-side and a caller who bypasses the browser bypasses them.

**[LIMIT, stated plainly]** Layers 1–3 stop an unapproved technique from reaching an honest client. They do not stop a hostile caller from sending arbitrary text to the open endpoint (F1), and they do not make the API itself safe. That is a Worker problem, not a library problem, and it stays open until Q5 is answered.

**[OPEN]** Whether `rejected` entries are retained in the library file (for audit and to prevent re-adding the same technique) or deleted. Retaining them is safer against accidental re-introduction, but requires the lint to ignore them.

---

### 22.5 Q3 — audit retention

**Why it matters.** The audit row is the only evidence that a routine existed and was deleted. It is also, by ruling 2, deliberately content-free — but it still carries `user_id`, which makes it personal data. Retention is therefore a privacy decision, not a storage decision.

| Option | Privacy | Evidentiary value | Ruling status | Cost |
| --- | --- | --- | --- | --- |
| **A. Retain until account deletion** | Moderate — identifiable while the account exists, deleted with it | Event-level history for the account's lifetime | **Current ruling** | None |
| **B. Time-limited (e.g. 90 days), then purge** | Better — exposure window is bounded | Recent history only; older deletions unprovable | Would modify ruling 2 | Needs a scheduler (pg_cron or a Worker cron) |
| **C. No audit row at all** | Best | None — deletion leaves no trace | Would reverse ruling 2 | None |

**[RECOMMENDED] A now, with B available later.** A is what was ruled, it stores no content, and it is the only option that survives account deletion correctly (the row is removed with the account). B is more privacy-preserving in the abstract but requires new scheduled infrastructure and would reopen the ruling; it should be an explicit, separate decision rather than an assumed refinement.

**If B is ever chosen**, the purge must key on `created_at`, only remove rows already unlinked (`routine_id is null`), and be recorded itself. Deleting linked rows would erase the creation record while the routine still exists.

**[NOTE]** The audit row should **not** appear in the user's data export as a separate JSON section unless explicitly designed; the export currently covers scans only (`account.js`), and adding event metadata changes that contract.

**[OPEN — Q3]** Confirm A as the retention rule, or authorise B with a stated window.

---

### 22.6 Q4 — whether any hash exception is justified

**Why it matters.** A hash is usually defended as "anonymous metadata". For this data it is not.

**Analysis.**

- The routine payload is drawn from a library of eight exercises and a small enum of profile answers. The input space is enumerable.
- A SHA-256 of canonical JSON is therefore vulnerable to offline confirmation: an attacker holding a tombstone hash can test plausible routines until one matches. That makes the hash a **content oracle**, not a neutral identifier.
- Ruling 2 already accepted the cost: the audit record cannot prove *which* payload existed. A hash exception would quietly undo that trade without restoring content.
- The integrity hash in D10 remains on the **live** routine row, where it detects drift while the routine exists. It dies with the row, which is the correct behaviour.

**[RECOMMENDED] No exception, and no `routine_hash` column anywhere in the audit table.** If a specific abuse investigation ever needs payload identity, it should be a documented, time-boxed, explicitly approved process outside the default schema — not a nullable column that becomes normal use.

**[OPEN — Q4]** Confirm "no exception" so the tombstone design is final.

---

### 22.7 Q5 — Cloudflare Worker access readiness

**Why it matters.** Five decisions (D8, D9, D35, D38, D41) and three questions (provider identity, request validation, failure handling) cannot be closed without seeing the Worker. Everything below is planning for that inspection; **no Cloudflare access was attempted**.

#### What the repository establishes (verified)

| Item | Status |
| --- | --- |
| Worker URL | Known: `https://debloat.fiokidahainiko.workers.dev/` |
| Worker source, `wrangler.toml`, bindings, routes | **Not in repository** (F4) |
| Deployment version or commit | Unknown |
| Provider chain (Groq → OpenRouter → Gemini) | Asserted in `COACH_AUDIT.md` and Section 12; **not verifiable from the repo** |
| Request authentication | None from the client (F1) |
| Model identity | Client-supplied string only (F2) |
| Rate limiting, caching, logging, cost caps | Unknown |
| Staging Worker | Unknown |

#### What the project owner must provide

One of these, in order of preference:

1. **Read-only source access** — `wrangler.toml` (redacted), entry file, imported modules, `wrangler deployments list`, and the live deployment's commit ID. No secret values.
2. **Scoped, expiring API token** — `Workers Scripts:Read`, `Workers Logs:Read`, `Account Analytics:Read` only. No edit, no deploy, no secret read.
3. **Read-only account membership** — viewer role on the account that owns the `fiokidahainiko` subdomain.

Plus, in every case: confirmation of **which Cloudflare account** owns the Worker, whether a **staging Worker** exists, and **explicit authorisation for one synthetic test request** (dummy profile, no PII, no real scan).

#### Inspection checklist and what to record

| # | Area | Questions to answer | Record |
| --- | --- | --- | --- |
| 1 | Request validation | Schema? size limit? unknown fields? malformed JSON? | Rules, not code dumps |
| 2 | Authentication / authorization | Is the endpoint open (F1)? Shared secret? Signed request? Origin check? | The actual model |
| 3 | Provider fallback | Order, failover triggers, per-provider timeout, retry count | Configuration, redacted |
| 4 | Model identification | Which model is used per provider; is the client `model` string honoured (F2)? | Provider→model map |
| 5 | Rate limiting | Key (IP, account, token), window, limit, response code | Numbers |
| 6 | Caching | Exists? Key composition? TTL? Cross-user risk (D38)? | Keying scheme |
| 7 | Logging and retention | Fields logged; are prompts or bodies stored; retention period | Field list only |
| 8 | Cost controls | Token caps, max output, spend guard, provider quotas | Limits |
| 9 | Failure handling | Error taxonomy; what is returned when all providers fail (D41) | Error shape |
| 10 | Output validation and safety | Any schema check? Any prohibited-claims filter? Any library allowlist (D35)? | Yes/no per control |

#### Redaction rules (unchanged from Section 20.3)

Never print, paste or screenshot secret values, tokens, keys or full environment dumps. Record **names** of bindings and which provider each belongs to. One synthetic request only; no load testing, no probing, no failover simulation against production.

#### If access is not provided

**[RECOMMENDED]** Treat the Worker contract as unverified in the risk register and ship Phase 3 with client-side limits only. Do not describe the provider chain, rate limits or model identity as facts anywhere user-visible, because they would not be.

**[OPEN — Q5]** Which access path will be provided, by whom, and by when.

---

### 22.8 Q6 — reviewer identity and scope

**Why it matters.** Ruling D31 makes expert-derived content conditional on "qualified review", and four further decisions (D18, D22, D24, and D40's rule content) inherit clinical wording. None of this can be satisfied by internal judgement.

**What is known (verified).** No reviewer is named anywhere in the repository or report. The eight existing entries are labelled `awaiting qualified review`. The safety stop text already in the library is neutral and reusable:

> "Stop immediately for pain, dizziness, worsening discomfort, numbness, or unexpected symptoms."

**What is needed before any expert-derived entry becomes eligible:**

| Item | Why | Supplied by |
| --- | --- | --- |
| Name and credential | `reviewedBy` must be a real person with a stated qualification | Owner |
| Registration/regulator, where applicable | Prevents unverifiable "registered" phrasing | Owner + reviewer |
| Scope of review | Technique safety, contraindications, claims wording, D18 escalation, D22 window, D24 questions | Owner + reviewer |
| Capacity and cadence | Per-entry review vs batch; expected turnaround | Reviewer |
| Sign-off artefact | The exact strings that populate `reviewedBy`, `reviewedAt`, `reviewScope` | Owner |
| Conflict-of-interest statement | Commercial ties to the techniques or creators | Reviewer |
| Decision on the eight | Whether the existing entries also need sign-off before public launch, or stay labelled general wellness | Owner |

**What cannot be done here.** No name, credential or endorsement may be invented, approximated, or inferred from the internet. An unverified reviewer is worse than none, because it converts an honest "unreviewed" label into a false claim.

**[RECOMMENDED interim default]** The eight stay AI-eligible under ruling 1; expert-derived entries stay excluded; the UI keeps "general wellness, not clinically reviewed" wording; discomfort handling uses the existing neutral safety text, which introduces no new clinical claim. D18's richer escalation copy waits for review.

**[OPEN — Q6]** Who reviews, in what scope, and whether the eight need review before launch.

---

### 22.9 Q7 — the `duration_days` bound and cadence consistency

**Why it matters.** The bound is not only a validation rule; it decides whether a user can be shown a 14-day plan and still be asked for a day-20 check-in.

**Verified facts.**

- Section 7.2 constrains `duration_days` to 1–14 and `checkin_day` to 1–21 (F9).
- `buildFallbackRoutine` produces `clamp(weeklyFrequency, 1, 7)` days (F10).
- The `app.js` prompt says the day count "may be shorter or longer than 21"; `results.html` imposes no count at all (F3).
- The follow-up window is days 18–21 (D22), which sits after a 14-day routine ends — coherent for the follow-up, incoherent for check-ins.

**[RECOMMENDED]**

1. Keep **1–14** as the product bound for now; it is the only bound already written down.
2. Derive the AI's `durationDays` from the same rule as the fallback (`clamp(weeklyFrequency, 1, 7)`) until the product decides otherwise. Two paths producing different day counts is a correctness bug, not a style issue.
3. Constrain check-ins to `1 <= checkin_day <= duration_days` at the application level now, and consider a database check via trigger in the migration. The 1–21 column bound alone permits impossible rows.
4. Defer the longer question — whether "weekly frequency" means days per week for several weeks, or a total number of days — to a product decision, because it changes the UI, the prompt and the schema together.

**[OPEN — Q7]** Confirm the 1–14 bound, and confirm which meaning of `weeklyFrequency` is intended.

---

### 22.10 Stage dependency map

No future stages are fixed by this map; it shows only where each open item can be closed.

| Work item | Finalise now | Needs Worker | Needs professional | Needs staging SQL | Needs PO approval |
| --- | --- | --- | --- | --- | --- |
| Q1 D7 field list | ✔ (after answer) | — | — | Snapshot round-trip test | ✔ |
| Q2 eligibility mechanism | ✔ (after answer) | — | — | — | ✔ |
| Q3 audit retention | ✔ (after answer) | — | — | Purge/TTL test if B | ✔ |
| Q4 no-hash confirmation | ✔ (after answer) | — | — | Schema assertion (T17) | ✔ |
| D8/D9 provenance contract | Partly — nulls accepted | ✔ | — | — | ✔ |
| D35 backend validation | — | ✔ | — | Contract test | ✔ |
| D38 caching | — | ✔ | — | Cross-user cache test (T15) | ✔ |
| D41 failure handling | — | ✔ | — | Failure-path test (T14) | ✔ |
| D31 reviewer gate | Policy ruled | — | ✔ | — | ✔ |
| D18 / D22 / D24 wording | — | — | ✔ | — | ✔ |
| D40 claims-lint release gate | Mechanism design only | — | ✔ (rule content) | CI test (T16) | ✔ |
| D2 / D12 / D27 immutability and deletion | Design ruled | — | — | T1, T6–T9, T17 | ✔ |
| D3 / D11 / D13 / D23 RLS and idempotency | Design ruled | — | — | T2–T5, T10–T12, T19 | ✔ |
| Production migration (D30) | — | — | — | Staging must pass first | ✔ explicit |
| Two-contract consolidation (F3) | ✔ design choice | — | — | Contract tests | ✔ |

Reading of the map: **Q1–Q4 can close without any external access**; only Q5 and Q6 cannot. That is the actionable shape of Stage 1.5.

---

### 22.11 Questions requiring explicit answers

Answers are requested as **A1–A11**. None is assumed, and no default below is treated as accepted.

| # | Question | Recommended default |
| --- | --- | --- |
| A1 | **Q1** — approve the 8 required survey fields and the measurement set in 22.3 (6 ratios, 6 asymmetry zones, classification, repeatability level, limitations), with `targetShape`/`expectedOutcome` optional? | Yes, as listed |
| A2 | **Q2** — approve `origin` + extended `reviewStatus` + derived `isGenerationEligible`, and the invariant that the eligible set is exactly the eight until a reviewer signs off? | Yes |
| A3 | **Q3** — confirm "retain until account deletion", or authorise time-limited retention (with a stated window)? | Retain until account deletion |
| A4 | **Q4** — confirm no hash exception, and no `routine_hash` column in the audit table? | No exception |
| A5 | **Q5** — which Worker access path (source, scoped token, or viewer), for which Cloudflare account, and is a staging Worker available? | Read-only source, if it exists |
| A6 | Is one synthetic request against the production Worker authorised for the inspection? | Yes, single request |
| A7 | **Q6** — reviewer identity, scope, and whether the eight entries need review before launch? | Eight stay labelled; expert-derived wait |
| A8 | **Q7** — confirm `duration_days` 1–14, and state whether `weekly_frequency` means days per week or total days? | 1–14; total days for now |
| A9 | **F8** — approve that Section 22.3 supersedes the Section 7.2 snapshot/provenance column draft for the future migration (no migration is created now)? | Yes |
| A10 | **F9** — should check-in day be capped by the routine's own duration, and if so, application-level or database trigger? | Application now, trigger later |
| A11 | **F3** — which of the two AI contracts becomes canonical (full-library system prompt in `app.js`, or ID-only contract in `results.html`)? | ID-only, per D34 |

Two further items are **recorded but not requested as answers**, because they are consequences rather than choices: the absence of a CI test runner (F11) and the open endpoint (F1) both block D40 and D35 respectively, and both belong to the Worker/CI work rather than to this question set.

---

### 22.12 Status

**Nothing in this section is approved.** A1–A11 are open. The Stage 1.4 rulings (D7, D8/D9, D27, D30, D31) are unchanged and are not reopened by anything above. Q1–Q4 have recommended defaults and can be closed without external access; Q5 and Q6 cannot. No Worker access was attempted. No migration exists. No test in this section was executed, and no test result is claimed.

---

## 23. Stage 2 implementation record — 2026-12-14

> **Status: PARTIAL IMPLEMENTATION, DEPLOYED.** This section records what actually changed, not a plan. It exists so the repository and this document cannot drift apart. Where work is blocked, the blocker is named.

### 23.1 Delivered and deployed

| Area | Change | Files |
| --- | --- | --- |
| Eligibility | `origin` added to all eight library entries; `isGenerationEligible`, `getGenerationEligibleIds`, `getEligibleLibrary` added; default-deny for unknown, pending, rejected or prohibited entries; ranking and sanitisation both filter through eligibility | `exercise-engine.mjs`, `exercise-engine.js` |
| Canonical AI contract | One request builder, response parser, structural validator, timeout and safe error taxonomy; both AI paths now call it; the model receives IDs plus a five-field projection, never instructions | `ai-contract.mjs`, `ai-contract.js`, `app.js`, `results.html` |
| Routine validation | Days capped at 14, exercises per day at 12, unknown IDs dropped, day duration recomputed from the library instead of trusted | `exercise-engine.mjs`, `exercise-engine.js`, `ai-contract.mjs` |
| Privacy disclosure | AI processing added to the third-party list, including what is sent, what is never sent, and what the client validator does | `privacy.html` |
| Tests | 30 new deterministic tests; 58 total passing | `routine-tests.mjs` |

### 23.2 Prepared, not active

| Area | State | Why it is not live |
| --- | --- | --- |
| Routine schema | `supabase/migrations/202612150001_routines.sql` written, **not applied** | D30 requires explicit product-owner approval before production |
| RLS and integrity tests | `supabase/tests/routines_rls.sql` written, **not executed** | Requires the migration in a staging project and two accounts |
| Routine client logic | `routine-model.mjs`, `routine-store.mjs` written and unit-tested | No page imports them yet; wiring a UI that writes to a non-existent table would break the site |
| Routine UI (save, history, check-ins, follow-up) | **Not implemented** | Depends on the unapplied migration |

### 23.3 Still blocked externally

| Blocker | Effect | Owner action needed |
| --- | --- | --- |
| Cloudflare Worker source or read-only access | The endpoint remains unauthenticated; JWT verification, rate limits, server-side output validation and model authority cannot be implemented or verified | Provide source, or a scoped read-only token, per Section 20 |
| Qualified reviewer | Expert-derived techniques remain excluded, correctly; the eight stay AI-eligible under the D31 ruling | Name a reviewer and scope |
| Migration approval | Routine persistence cannot be activated or tested against a real database | Approve staging, then production |

### 23.4 What the deployment does not claim

The endpoint is still publicly callable. The client now sends less data, validates more strictly, and fails safely, but none of that is an authentication control. No user-visible routine-saving feature was shipped, so no release depends on an unapplied migration.

---

## Appendix A — Unverified register

| Item | Status | Impact | Resolution |
| --- | --- | --- | --- |
| "Zeta" identity | `UNVERIFIED` | Excluded from library and prompts | Needs full name + first-party source |
| Shelly Marshall licensure/certification | `UNVERIFIED` | Attribution limited to "founder"; no clinical framing | Request credentials or keep limited |
| Worker internals (providers, validation, rate limits, logging, cost) | `UNVERIFIED` | Phase 3 and 7 cannot be signed off | Inspect live Worker source/config |
| Ada Ooi statutory registration details | Not stated on reviewed page | Avoid "registered" phrasing | Verify with regulator if needed |
| Full citation metadata (volume/pages/authors) | Partially verified | Citations must not render until complete | Re-extract from index at Phase 1 |
| PMID 36170573 content | No abstract available | Cannot be cited for any finding | Cite only as "a review exists" or drop |
| Exact protocol parameters of PMID 29299598 | Not re-extracted | Cannot state session length/frequency in UI | Re-read full text before publishing |
| Google OAuth provider status | Reported not enabled (pre-existing) | Blocks account features in live testing | Out of scope for this stage |
| Zeta natural-person identity (Stage 1.1) | `UNVERIFIED` — account `@zeta.psl` is verified, person is not | No attribution, no technique use | Keep excluded indefinitely unless first-party confirmation appears |
| Trevor Larcom health/fitness qualification | `UNVERIFIED` — acting identity is verified | Cannot use as an authority | Keep excluded |
| Vampfinalboss YouTube handle | Conflicting indexed handles | Do not link a YouTube handle | Confirm before any citation |
| Vmogsu real identity | `UNVERIFIED`; `@vmogsu` (18 followers) is a name collision | Risk of attributing to the wrong account | Keep excluded |
| Bojack primary handle and legal identity | `UNVERIFIED`; only an "alt" account confirmed | Cannot attribute the "METHOD" | Keep excluded |
| Chad Rankings exercise instructions | Not viewed; only names/durations on public pages | Cannot evaluate safety of their exact method | Do not reproduce or endorse |
| Qualified reviewer | **Not identified — must not be invented** | The eight existing entries stay AI-eligible (D31 ruling); expert-derived entries stay `awaiting qualified review` and out of approved AI context | Contract a reviewer; until then, do not add expert-derived entries to the eligible library |
| Worker read-only access | Not granted in Stage 1.1 | Phase 3/7 sign-off blocked | Follow Section 20 checklist |

## Appendix B — Prohibited claims (lint list, initial)

Phrases and variants that must never appear in generated or rendered content:

- detox, detoxify, flush toxins, drain toxins, toxin removal
- melts fat, burns fat, removes facial fat, spot reduction
- resculpts bone, changes bone structure, narrows the jawbone, moves the mandible
- permanent lift, permanently lifted, irreversible lift, face lift without surgery
- clinically proven, doctor recommended, dermatologist approved (unless a real, specific, sourced endorsement exists — none does)
- guarantees, guaranteed results, works for everyone
- cures, treats, heals (any medical condition)
- lymphatic "cleanse"
- "your scan proves", "the scan shows improvement"

Stage 1.1 additions (Chad Rankings / looksmaxxing vocabulary):

- forward growth, forward-grown, grow your jaw forward
- bonesmashing, bone smashing, "build bone" by impact
- hunter eyes, "hunter eye" exercises
- mewing reshapes bone, mewing changed my bone structure
- slim nose, nose narrowing, reshape the nasal bone
- jaw sculpting, jawline sculpting (as a shape change)
- "hyoid" as a cosmetic target
- masseter hypertrophy for jaw width
- nicotine to "shrink" facial blood vessels; "40% blood flow"
- peptides, SARMs or any drug recommendation in a routine
- "rising in the Chad rankings", "become a chad", "looksmax to a higher tier"

## Appendix C — Source index

First-party:
- `https://faceyogamethod.com/about/`
- `https://www.faceyogaexpert.com/about`
- `https://www.faceyogaexpert.com/resource_redirect/landing_pages/2149223039`
- `https://www.001london.co.uk/pages/longevity-clinic-experts`
- `https://www.001london.co.uk/pages/about-us`
- `https://www.beautyshamans.com/pages/our-story`
- `https://lanshin.com/pages/about`
- `https://cecilybraden.com/cecily-j-braden/`
- `https://www.lisalevittgainsley.com/about`

Bibliographic (verified identifiers):
- PMID 29299598 — DOI 10.1001/jamadermatol.2017.5142
- PMID 41322034
- PMID 40439289
- PMID 40428798
- PMID 41980413 — DOI 10.1016/j.amjoto.2026.104827
- PMID 36170573

Stage 1.1 creator and ecosystem sources (identity/reach context only — not evidence of efficacy):
- `https://www.tiktok.com/@zeta.psl` (also `https://www.tiktok.com/@.zeta.psl`, alt)
- `https://www.tiktok.com/@trevorlarcom`, `https://www.instagram.com/trevorlarcom/`, `https://www.imdb.com/name/nm4776259/`
- `https://www.tiktok.com/@vampfinalboss`, `https://www.instagram.com/vampfinalboss/`
- `https://www.tiktok.com/@humblemogger` (display name "vmogsu"), `https://www.instagram.com/humblemogger/`
- `https://www.tiktok.com/@true_bojack` (alt account; primary handle unconfirmed)
- `https://chad-rankings.com/programs/` and the individual program pages (`/programs/jawline/`, `/programs/hunter-eyes/`, `/programs/hollow-cheeks/`, `/programs/slim-nose/`, `/programs/debloat/`, `/programs/defined-neck/`, `/programs/glow-skin/`)
- `https://officialchadrankings.com/`
- `https://apps.apple.com/us/app/chad-rankings-face-rating-ai/id6767222107`

Repository evidence:
- `app.js` (routine generation, cloud save trigger)
- `results.html` (duplicate inline AI, localStorage-only persistence)
- `exercise-engine.mjs` (library, eligibility, fallback, sanitizer)
- `scan-store.mjs` (scan persistence, `routine_snapshot`)
- `guided-scan.mjs` (`compareScanSessions`, limitations)
- `account.js`, `account.html` (history, comparison, export)
- `supabase/migrations/202612130001_init.sql` (schema, RLS, cascade)
- `COACH_AUDIT.md`, `TECHNICAL_AUDIT_REPORT.md` (prior findings)

---

**End of Stage 1 planning report, Stage 1.1 research addendum, Stage 1.3 consolidated decision proposal, Stage 1.4 ruling record and Stage 1.5 outstanding-decision analysis. No code, schema, configuration, Worker setting, or user data was changed. Five policy rulings are recorded in Section 21.7; Q1–Q4 have recommended defaults awaiting answers A1–A11; D1–D41 otherwise remain proposals, and nothing is approved for implementation.**
