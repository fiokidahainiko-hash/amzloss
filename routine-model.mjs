/*
 * Routine data model (pure functions, no DOM, no network).
 *
 * Implements the decisions recorded in Sections 21.2 and 22.3:
 * - survey snapshot: the eight fields that actually drive selection;
 * - measurement snapshot: ratios, asymmetry zones, classification,
 *   repeatability and limitations only;
 * - no pixel measurements, no landmarks, no images, no diagnostics;
 * - provenance may be null where the value is genuinely unknown;
 * - one SHA-256 hash of the canonical routine, on the live row only.
 */

export const ROUTINE_SCHEMA_VERSION = "1.0.0";
export const MAX_DURATION_DAYS = 14;
export const MAX_CHECKIN_DAY = 21;

const SURVEY_FIELDS = [
  ["primary_goal", (profile) => profile.primaryGoal || profile.mainGoal || "Overall wellness"],
  ["secondary_goal", (profile) => profile.secondaryGoal || profile.biggestConcern || ""],
  ["target_areas", (profile) => profile.targetAreas || ""],
  ["preferred_intensity", (profile) => profile.preferredIntensity || "gentle"],
  ["daily_time_minutes", (profile) => Number(profile.dailyTime) || 5],
  ["weekly_frequency", (profile) => Number(profile.weeklyFrequency) || 4],
  ["comfort_restrictions", (profile) => profile.comfortRestrictions || "None"],
  ["exercise_preferences", (profile) => profile.exercisePreferences || ""]
];

const RATIO_KEYS = [
  "faceLengthToCheekWidth",
  "jawToCheekWidth",
  "upperFaceToCheekWidth",
  "jawToLowerFaceHeight",
  "eyeToCheekWidth",
  "mouthToCheekWidth"
];

const ZONE_KEYS = ["eyes", "nose", "mouth", "jaw", "brows", "cheeks"];

function finiteOrNull(value) {
  return Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : null;
}

export function buildSurveySnapshot(profile = {}) {
  const snapshot = {};
  for (const [key, read] of SURVEY_FIELDS) {
    const value = read(profile);
    snapshot[key] = typeof value === "number" ? value : String(value ?? "").slice(0, 160);
  }
  return snapshot;
}

export function buildMeasurementSnapshot(scan) {
  if (!scan || scan.validationStatus !== "valid" || !scan.measurementVersion) return null;
  const ratios = {};
  const sourceRatios = scan.ratios || {};
  for (const key of RATIO_KEYS) {
    if (sourceRatios[key] !== undefined) ratios[key] = finiteOrNull(sourceRatios[key]);
  }
  const zones = {};
  const sourceZones = scan.asymmetry?.zonePercent || {};
  for (const key of ZONE_KEYS) {
    if (sourceZones[key] !== undefined) zones[key] = finiteOrNull(sourceZones[key]);
  }
  const classification = scan.classification || {};
  return {
    measurement_version: scan.measurementVersion,
    scan_schema_version: scan.schemaVersion || null,
    validation_status: "valid",
    ratios,
    asymmetry_zone_percent: zones,
    classification: {
      label: classification.label ?? scan.faceShape ?? null,
      tendency: classification.tendency ?? scan.faceShapeTendency ?? null,
      width_pattern: classification.widthPattern ?? scan.faceShapeWidthPattern ?? null
    },
    repeatability_level: scan.repeatability?.level ?? null,
    limitations: Array.isArray(scan.limitations) ? scan.limitations.slice(0, 10).map((item) => String(item).slice(0, 240)) : []
  };
}

export function buildHistorySnapshot(history = {}) {
  return {
    discomfort_exercise_ids: (Array.isArray(history.discomfortExerciseIds) ? history.discomfortExerciseIds : []).slice(0, 20).map(String),
    too_difficult: (Array.isArray(history.tooDifficult) ? history.tooDifficult : []).slice(0, 20).map(String),
    requested_focus: history.requestedFocus ? String(history.requestedFocus).slice(0, 80) : null
  };
}

/**
 * Provenance is stored even when most values are unknown. Nothing is invented:
 * an unknown identifier stays null and is marked as such.
 */
export function buildProvenance({
  generationSource = "ai",
  provider = null,
  modelName = null,
  promptVersion = null,
  libraryVersion = null,
  engineVersion = null,
  measurementVersion = null,
  scanSchemaVersion = null,
  contractVersion = null,
  provenanceSource = "unknown",
  verificationStatus = "unverified"
} = {}) {
  return {
    generation_source: ["ai", "fallback", "import"].includes(generationSource) ? generationSource : "import",
    provider: provider || null,
    model_name: modelName || null,
    prompt_version: promptVersion || null,
    library_version: libraryVersion || null,
    engine_version: engineVersion || null,
    measurement_version: measurementVersion || null,
    scan_schema_version: scanSchemaVersion || null,
    contract_version: contractVersion || null,
    provenance_source: ["worker_reported", "client_only", "unknown"].includes(provenanceSource) ? provenanceSource : "unknown",
    verification_status: ["verified", "unverified", "not_applicable"].includes(verificationStatus) ? verificationStatus : "unverified"
  };
}

/** Deterministic JSON: object keys sorted, arrays preserved. */
export function canonicalise(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalise(item)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalise(value[key])}`).join(",")}}`;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return "null";
  return JSON.stringify(value);
}

export async function routineHash(routine, cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.subtle) throw new Error("crypto-unavailable");
  const bytes = new TextEncoder().encode(canonicalise(routine));
  const digest = await cryptoImpl.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function routineDurationDays(routine, weeklyFrequency = null) {
  const days = Array.isArray(routine?.days) ? routine.days.length : 0;
  if (days > 0) return Math.max(1, Math.min(MAX_DURATION_DAYS, days));
  const frequency = Number(weeklyFrequency);
  if (Number.isFinite(frequency)) return Math.max(1, Math.min(7, Math.round(frequency)));
  return 1;
}

export async function buildRoutineRow({
  userId,
  clientRoutineId,
  routine,
  profile = {},
  scan = null,
  history = {},
  scanSessionId = null,
  supersedesRoutineId = null,
  provenance = {}
}) {
  if (!userId) throw new Error("routine-missing-user");
  if (!clientRoutineId) throw new Error("routine-missing-client-id");
  if (!routine || !Array.isArray(routine.days) || !routine.days.length) throw new Error("routine-invalid-payload");
  const measurementSnapshot = buildMeasurementSnapshot(scan);
  const row = {
    user_id: userId,
    client_routine_id: String(clientRoutineId),
    scan_session_id: scanSessionId || null,
    supersedes_routine_id: supersedesRoutineId || null,
    schema_version: ROUTINE_SCHEMA_VERSION,
    generation_source: provenance.generation_source || "ai",
    provider: provenance.provider || null,
    model_name: provenance.model_name || null,
    prompt_version: provenance.prompt_version || null,
    library_version: provenance.library_version || null,
    engine_version: provenance.engine_version || null,
    measurement_version: measurementSnapshot?.measurement_version || null,
    scan_schema_version: measurementSnapshot?.scan_schema_version || null,
    contract_version: provenance.contract_version || null,
    provenance_source: provenance.provenance_source || "unknown",
    verification_status: provenance.verification_status || "unverified",
    survey_snapshot: buildSurveySnapshot(profile),
    measurement_snapshot: measurementSnapshot,
    history_snapshot: buildHistorySnapshot(history),
    routine,
    routine_hash: await routineHash(routine),
    duration_days: routineDurationDays(routine, profile.weeklyFrequency),
    weekly_frequency: Number(profile.weeklyFrequency) || null
  };
  return row;
}

/** Check-in validation: day must exist inside the routine and stay <= 21. */
export function validateCheckin({ checkinDay, durationDays, adherence, discomfort = false, discomfortNote = null, notes = null }) {
  const errors = [];
  const day = Number(checkinDay);
  if (!Number.isInteger(day) || day < 1) errors.push("invalid-day");
  if (Number.isInteger(day) && Number(durationDays) > 0 && day > Number(durationDays)) errors.push("day-outside-routine");
  if (Number.isInteger(day) && day > MAX_CHECKIN_DAY) errors.push("day-outside-supported-range");
  if (!["completed", "partial", "skipped"].includes(adherence)) errors.push("invalid-adherence");
  if (discomfortNote != null && String(discomfortNote).length > 500) errors.push("note-too-long");
  if (notes != null && String(notes).length > 1000) errors.push("notes-too-long");
  return {
    ok: errors.length === 0,
    errors,
    row: errors.length ? null : {
      checkin_day: day,
      adherence,
      discomfort: Boolean(discomfort),
      discomfort_note: discomfortNote == null ? null : String(discomfortNote),
      notes: notes == null ? null : String(notes)
    }
  };
}

const api = {
  ROUTINE_SCHEMA_VERSION,
  MAX_DURATION_DAYS,
  MAX_CHECKIN_DAY,
  buildSurveySnapshot,
  buildMeasurementSnapshot,
  buildHistorySnapshot,
  buildProvenance,
  canonicalise,
  routineHash,
  routineDurationDays,
  buildRoutineRow,
  validateCheckin
};

if (typeof window !== "undefined") window.DebloatRoutineModel = api;
