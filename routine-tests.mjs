/*
 * Stage 2 tests: eligibility, canonical AI contract, snapshots, persistence.
 *
 * These are deterministic unit tests. They do NOT prove RLS, the Worker, or
 * real Supabase behaviour, and no network request is made.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  EXERCISE_LIBRARY,
  isGenerationEligible,
  getGenerationEligibleIds,
  getEligibleLibrary,
  sanitizeRoutine,
  calculateRoutineDuration
} from "./exercise-engine.mjs";

import {
  AI_CONTRACT_VERSION,
  buildRoutineRequest,
  buildSurveyContext,
  buildScanContext,
  validateCandidate,
  parseRoutineJson,
  extractModelContent,
  generateRoutine
} from "./ai-contract.mjs";

import {
  buildSurveySnapshot,
  buildMeasurementSnapshot,
  buildHistorySnapshot,
  buildProvenance,
  canonicalise,
  routineHash,
  routineDurationDays,
  buildRoutineRow,
  validateCheckin,
  MAX_DURATION_DAYS
} from "./routine-model.mjs";

import {
  saveRoutine,
  deleteRoutine,
  saveCheckin,
  followupDue,
  followupDueDate,
  routinesExportPayload,
  isDuplicateError
} from "./routine-store.mjs";

const EIGHT = [
  "jaw-relax-breath",
  "facial-reset-breath",
  "cheek-mobility",
  "neck-range",
  "posture-reset",
  "temple-self-care",
  "under-eye-rest",
  "jaw-posture"
];

const profile = {
  primaryGoal: "Defined Jawline",
  secondaryGoal: "Jaw Tension",
  targetAreas: "Jawline & jaw tension",
  preferredIntensity: "Gentle",
  dailyTime: 5,
  weeklyFrequency: 4,
  comfortRestrictions: "None",
  exercisePreferences: "Guided movement"
};

/* ------------------------------------------------------------------ */
/* Eligibility                                                         */
/* ------------------------------------------------------------------ */

test("the eligible set is exactly the eight existing library entries", () => {
  const ids = getGenerationEligibleIds().sort();
  assert.deepEqual(ids, [...EIGHT].sort());
  assert.equal(getEligibleLibrary().length, 8);
});

test("every existing entry is marked as existing-library", () => {
  for (const entry of EXERCISE_LIBRARY) {
    assert.equal(entry.origin, "existing-library", entry.id);
  }
});

test("eligibility defaults to deny for anything without explicit approval metadata", () => {
  assert.equal(isGenerationEligible(null), false);
  assert.equal(isGenerationEligible({}), false);
  assert.equal(isGenerationEligible({ id: "x" }), false);
  assert.equal(isGenerationEligible({ id: "x", origin: "unknown" }), false);
  assert.equal(isGenerationEligible({ id: "x", origin: "expert-derived", reviewStatus: "draft" }), false);
  assert.equal(isGenerationEligible({ id: "x", origin: "expert-derived", reviewStatus: "awaiting qualified review" }), false);
  assert.equal(isGenerationEligible({ id: "x", origin: "expert-derived", reviewStatus: "approved" }), false, "approval without a reviewer is not enough");
  assert.equal(isGenerationEligible({ id: "x", origin: "expert-derived", reviewStatus: "approved", reviewedBy: "r" }), false, "approval without a timestamp is not enough");
  assert.equal(isGenerationEligible({ id: "x", origin: "expert-derived", reviewStatus: "approved", reviewedBy: "r", reviewedAt: "2026-01-01" }), true);
});

test("rejected and prohibited entries are never eligible, whatever the origin", () => {
  assert.equal(isGenerationEligible({ id: "x", origin: "existing-library", reviewStatus: "rejected" }), false);
  assert.equal(isGenerationEligible({ id: "x", origin: "existing-library", reviewStatus: "prohibited" }), false);
  assert.equal(isGenerationEligible({ id: "x", origin: "expert-derived", reviewStatus: "prohibited", reviewedBy: "r", reviewedAt: "t" }), false);
});

test("sanitizeRoutine cannot surface an ineligible exercise even when it is requested", () => {
  const routine = sanitizeRoutine({
    programTitle: "Plan",
    days: [{ dayNumber: 1, exercises: [{ exerciseId: "jaw-relax-breath" }, { exerciseId: "unknown-technique" }] }]
  }, profile, {});
  assert.ok(routine);
  assert.equal(routine.days[0].exercises.length, 1);
  assert.equal(routine.days[0].exercises[0].id, "jaw-relax-breath");
});

test("sanitizeRoutine rebuilds day duration from the library instead of trusting the model", () => {
  const routine = sanitizeRoutine({
    programTitle: "Plan",
    days: [{ dayNumber: 1, durationSeconds: 9999, duration: "166 minutes", exercises: [{ exerciseId: "jaw-relax-breath" }] }]
  }, profile, {});
  const expected = calculateRoutineDuration(routine.days[0].exercises);
  assert.equal(routine.days[0].durationSeconds, expected);
  assert.notEqual(routine.days[0].durationSeconds, 9999);
});

/* ------------------------------------------------------------------ */
/* Canonical AI contract                                               */
/* ------------------------------------------------------------------ */

test("the request contract sends ids and a reduceed projection, never instructions", () => {
  const body = buildRoutineRequest({ profile, history: {}, scan: null, library: getEligibleLibrary() });
  assert.equal(body.contractVersion, AI_CONTRACT_VERSION);
  const userContent = JSON.parse(body.messages[1].content);
  assert.deepEqual(userContent.allowedExerciseIds.sort(), [...EIGHT].sort());
  const first = userContent.exerciseLibrary[0];
  assert.deepEqual(Object.keys(first).sort(), ["category", "difficulty", "id", "name", "targetAreas"]);
  assert.equal(first.steps, undefined);
  assert.equal(first.safety, undefined);
  assert.equal(first.contraindications, undefined);
});

test("the contract carries only the eight survey fields and no personal defaults", () => {
  const context = buildSurveyContext({ ...profile, sleepPattern: "5h", display_name: "real name" });
  assert.deepEqual(Object.keys(context).sort(), [
    "comfortRestrictions", "dailyTime", "exercisePreferences", "preferredIntensity",
    "primaryGoal", "secondaryGoal", "targetAreas", "weeklyFrequency"
  ].sort());
  assert.equal(context.sleepPattern, undefined);
  assert.equal(context.display_name, undefined);
});

test("scan context is omitted for unsupported or invalid scans", () => {
  const invalid = buildScanContext({ validationStatus: "incomplete", measurementVersion: "3.1.0" }, "3.1.0");
  assert.ok(invalid.note);
  const old = buildScanContext({ validationStatus: "valid", measurementVersion: "2.0.0" }, "3.1.0");
  assert.ok(old.note);
  const valid = buildScanContext({ validationStatus: "valid", measurementVersion: "3.1.0", ratios: { jawToCheekWidth: 0.9 } }, "3.1.0");
  assert.equal(valid.measurementVersion, "3.1.0");
  assert.deepEqual(valid.ratios, { jawToCheekWidth: 0.9 });
});

test("candidate validation rejects unknown ids, empty days and oversized plans", () => {
  const unknown = validateCandidate({ days: [{ dayNumber: 1, exercises: [{ exerciseId: "invented" }] }] }, EIGHT);
  assert.equal(unknown.ok, false);
  assert.ok(unknown.errors.some((error) => error.startsWith("unknown-exercise")));

  const empty = validateCandidate({ days: [] }, EIGHT);
  assert.equal(empty.ok, false);

  const tooLong = validateCandidate({
    days: Array.from({ length: 20 }, (_, index) => ({ dayNumber: index + 1, exercises: [{ exerciseId: "jaw-relax-breath" }] }))
  }, EIGHT);
  assert.equal(tooLong.ok, false);
  assert.ok(tooLong.errors.includes("too-many-days"));

  const good = validateCandidate({ days: [{ dayNumber: 1, exercises: [{ exerciseId: "jaw-relax-breath" }] }] }, EIGHT);
  assert.equal(good.ok, true);
  assert.deepEqual(good.candidate.days[0].exerciseIds, ["jaw-relax-breath"]);
});

test("model output is parsed safely and never executed blindly", () => {
  assert.deepEqual(parseRoutineJson("```json\n{\"a\":1}\n```"), { a: 1 });
  assert.throws(() => parseRoutineJson(""), /empty-model-response/);
  assert.throws(() => parseRoutineJson("not json"), /malformed-model-json/);
  assert.equal(extractModelContent({ choices: [{ message: { content: "{}" } }] }), "{}");
  assert.equal(extractModelContent({ content: "{}" }), "{}");
  assert.equal(extractModelContent({}), null);
});

test("generateRoutine returns safe errors for provider failure, malformed JSON and invalid ids", async () => {
  const failing = await generateRoutine({
    profile, library: getEligibleLibrary(), allowedIds: EIGHT,
    fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) })
  });
  assert.equal(failing.ok, false);
  assert.equal(failing.error, "http-429");

  const malformed = await generateRoutine({
    profile, library: getEligibleLibrary(), allowedIds: EIGHT,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "nope" } }] }) })
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error, "malformed-model-json");

  const invented = await generateRoutine({
    profile, library: getEligibleLibrary(), allowedIds: EIGHT,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ days: [{ dayNumber: 1, exercises: [{ exerciseId: "new-fad" }] }] }) } }] })
    })
  });
  assert.equal(invented.ok, false);
  assert.equal(invented.error, "validation-failed");
});

test("generateRoutine succeeds for a valid id-only response", async () => {
  const result = await generateRoutine({
    profile, library: getEligibleLibrary(), allowedIds: EIGHT,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ programTitle: "P", summary: "S", days: [{ dayNumber: 1, focus: "F", exercises: [{ exerciseId: "jaw-relax-breath" }] }] }) } }] })
    })
  });
  assert.equal(result.ok, true);
  assert.equal(result.candidate.days[0].exerciseIds[0], "jaw-relax-breath");
});

/* ------------------------------------------------------------------ */
/* Snapshots                                                           */
/* ------------------------------------------------------------------ */

test("survey snapshot stores exactly the eight required fields", () => {
  const snapshot = buildSurveySnapshot({ ...profile, sleepPattern: "4h", expectedOutcome: "x", previousRoutineExperience: "y" });
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "comfort_restrictions", "daily_time_minutes", "exercise_preferences", "preferred_intensity",
    "primary_goal", "secondary_goal", "target_areas", "weekly_frequency"
  ].sort());
});

test("measurement snapshot excludes pixels, landmarks, diagnostics and raw scan data", () => {
  const scan = {
    validationStatus: "valid",
    measurementVersion: "3.1.0",
    schemaVersion: "1.0.0",
    measurements: { cheekWidth: 123.4, jawWidth: 99.1 },
    landmarks: [{ x: 0.1, y: 0.2 }],
    ratios: { jawToCheekWidth: 0.91, faceLengthToCheekWidth: 1.5, notARealRatio: 9 },
    asymmetry: { zonePercent: { jaw: 0.4, eyes: 0.2 } },
    classification: { label: "oval", tendency: "balanced", widthPattern: "jaw narrower than cheekbones" },
    repeatability: { level: "good", label: "Good" },
    limitations: ["2D geometry only"],
    diagnostics: { secret: true }
  };
  const snapshot = buildMeasurementSnapshot(scan);
  const serialised = JSON.stringify(snapshot);
  assert.equal(serialised.includes("cheekWidth"), false);
  assert.equal(serialised.includes("landmark"), false);
  assert.equal(serialised.includes("diagnostics"), false);
  assert.equal(serialised.includes("notARealRatio"), false);
  assert.deepEqual(Object.keys(snapshot.ratios), ["faceLengthToCheekWidth", "jawToCheekWidth"]);
  assert.equal(snapshot.classification.tendency, "balanced");
});

test("measurement snapshot is null for invalid scans", () => {
  assert.equal(buildMeasurementSnapshot(null), null);
  assert.equal(buildMeasurementSnapshot({ validationStatus: "incomplete", measurementVersion: "3.1.0" }), null);
});

test("history snapshot keeps only the three keys that affect selection", () => {
  assert.deepEqual(buildHistorySnapshot({ discomfortExerciseIds: ["a"], tooDifficult: ["b"], requestedFocus: "jaw", extra: 1 }), {
    discomfort_exercise_ids: ["a"], too_difficult: ["b"], requested_focus: "jaw"
  });
});

test("provenance never invents identifiers and records the source", () => {
  const provenance = buildProvenance({ generationSource: "ai" });
  assert.equal(provenance.provider, null);
  assert.equal(provenance.model_name, null);
  assert.equal(provenance.prompt_version, null);
  assert.equal(provenance.provenance_source, "unknown");
  assert.equal(provenance.verification_status, "unverified");
  const reported = buildProvenance({ generationSource: "ai", provider: "groq", modelName: "m", provenanceSource: "worker_reported", verificationStatus: "verified" });
  assert.equal(reported.provider, "groq");
});

/* ------------------------------------------------------------------ */
/* Canonical JSON, hash, row                                           */
/* ------------------------------------------------------------------ */

test("canonical JSON is stable regardless of key order", () => {
  assert.equal(canonicalise({ b: 1, a: { d: 2, c: 3 } }), canonicalise({ a: { c: 3, d: 2 }, b: 1 }));
});

test("the routine hash is deterministic and changes with content", async () => {
  const first = await routineHash({ days: [{ exercises: ["a"] }] });
  const second = await routineHash({ days: [{ exercises: ["a"] }] });
  const different = await routineHash({ days: [{ exercises: ["b"] }] });
  assert.equal(first, second);
  assert.notEqual(first, different);
  assert.match(first, /^[0-9a-f]{64}$/);
});

test("duration is clamped and derived from weekly frequency when no days exist", () => {
  assert.equal(routineDurationDays({ days: new Array(3) }), 3);
  assert.equal(routineDurationDays({ days: new Array(20) }), MAX_DURATION_DAYS);
  assert.equal(routineDurationDays({}, 6), 6);
  assert.equal(routineDurationDays({}, 99), 7);
});

test("buildRoutineRow stores minimal snapshots, a hash and honest provenance", async () => {
  const routine = sanitizeRoutine({ days: [{ dayNumber: 1, exercises: [{ exerciseId: "jaw-relax-breath" }] }] }, profile, {});
  const row = await buildRoutineRow({
    userId: "user-1",
    clientRoutineId: "client-1",
    routine,
    profile,
    scan: null,
    history: { discomfortExerciseIds: ["cheek-mobility"] },
    provenance: buildProvenance({ generationSource: "ai" })
  });
  assert.equal(row.user_id, "user-1");
  assert.equal(row.client_routine_id, "client-1");
  assert.match(row.routine_hash, /^[0-9a-f]{64}$/);
  assert.equal(row.provider, null);
  assert.equal(row.library_version, null);
  assert.equal(row.measurement_snapshot, null);
  assert.equal(row.duration_days, 1);
  assert.deepEqual(row.history_snapshot.discomfort_exercise_ids, ["cheek-mobility"]);
});

/* ------------------------------------------------------------------ */
/* Persistence logic                                                   */
/* ------------------------------------------------------------------ */

function clientWithUser(id = "user-1") {
  return { auth: { getSession: async () => ({ data: { session: { user: { id } } }, error: null }) } };
}

test("a duplicate retry resolves to the existing routine instead of creating another", async () => {
  const client = clientWithUser();
  client.from = () => ({
    insert: () => ({
      select: () => ({
        single: async () => ({ data: null, error: { code: "23505", message: "duplicate key" } })
      })
    }),
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { id: "row-1", client_routine_id: "client-1" }, error: null })
      })
    })
  });
  const result = await saveRoutine({ client, row: { user_id: "user-1", client_routine_id: "client-1" } });
  assert.equal(result.status, "saved");
  assert.equal(result.duplicate, true);
  assert.equal(result.id, "row-1");
});

test("saveRoutine refuses mismatched or unauthenticated users", async () => {
  const anon = { auth: { getSession: async () => ({ data: { session: null }, error: null }) } };
  assert.equal((await saveRoutine({ client: anon, row: { user_id: "user-1", client_routine_id: "c" } })).status, "unauthenticated");
  const other = clientWithUser("user-2");
  const mismatch = await saveRoutine({ client: other, row: { user_id: "user-1", client_routine_id: "c" } });
  assert.equal(mismatch.status, "invalid");
  assert.equal(mismatch.error, "user-mismatch");
});

test("deletion goes through the authorised function, never a table delete", async () => {
  let called = null;
  const client = { rpc: async (name, params) => { called = { name, params }; return { error: null }; } };
  const result = await deleteRoutine(client, "routine-1");
  assert.equal(result.ok, true);
  assert.deepEqual(called, { name: "delete_own_routine", params: { target_id: "routine-1" } });
});

test("check-ins are capped by the routine's own duration", () => {
  assert.equal(validateCheckin({ checkinDay: 8, durationDays: 7, adherence: "completed" }).ok, false);
  assert.equal(validateCheckin({ checkinDay: 7, durationDays: 7, adherence: "completed" }).ok, true);
  assert.equal(validateCheckin({ checkinDay: 22, durationDays: 21, adherence: "completed" }).ok, false);
  assert.equal(validateCheckin({ checkinDay: 1, durationDays: 7, adherence: "nope" }).ok, false);
  assert.equal(validateCheckin({ checkinDay: 1, durationDays: 7, adherence: "completed", discomfortNote: "x".repeat(501) }).ok, false);
});

test("a check-in outside the routine is rejected before any request is made", async () => {
  let touched = false;
  const client = { from: () => { touched = true; return {}; } };
  const result = await saveCheckin({ client, routineId: "r", userId: "u", checkinDay: 9, durationDays: 7, adherence: "completed" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "invalid-checkin");
  assert.equal(touched, false);
});

test("duplicate detection covers Postgres and message variants", () => {
  assert.equal(isDuplicateError({ code: "23505" }), true);
  assert.equal(isDuplicateError({ message: "duplicate key value" }), true);
  assert.equal(isDuplicateError({ message: "boom" }), false);
});

test("follow-up window is days 18-21 after creation and is time-bounded", () => {
  const created = "2026-01-01T00:00:00.000Z";
  const window = followupDueDate(created);
  assert.equal(window.start.slice(0, 10), "2026-01-19");
  assert.equal(window.end.slice(0, 10), "2026-01-22");
  assert.equal(followupDue(created, new Date("2026-01-10T00:00:00Z")), false);
  assert.equal(followupDue(created, new Date("2026-01-20T00:00:00Z")), true);
  assert.equal(followupDue(created, new Date("2026-02-20T00:00:00Z")), false);
});

test("routine export includes payloads but never hashes or audit data", () => {
  const payload = routinesExportPayload([{ client_routine_id: "c", created_at: "t", generation_source: "ai", duration_days: 3, survey_snapshot: {}, measurement_snapshot: null, routine: { days: [] } }]);
  const serialised = JSON.stringify(payload);
  assert.equal(serialised.includes("routine_hash"), false);
  assert.equal(serialised.includes("audit"), false);
  assert.equal(payload.routineCount, 1);
});
