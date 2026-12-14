/*
 * Canonical AI request/response contract (single source of truth).
 *
 * Both routine-generation paths (`app.js` `generateRoutine` and the inline
 * curator in `results.html`) must build requests and validate responses here.
 *
 * Security posture, stated honestly:
 * - The Worker endpoint is currently unauthenticated (Section 22 finding F1).
 *   This module therefore does NOT claim to authenticate anything. It adds a
 *   timeout, a bounded payload, strict ID validation and safe error handling.
 * - `model` is sent only as a backwards-compatible hint. The Worker must treat
 *   it as non-authoritative once source access exists (Section 22, Q5).
 * - No API key or secret is ever read or sent here.
 */

export const AI_CONTRACT_VERSION = "1.0.0";
export const WORKER_ENDPOINT = "https://debloat.fiokidahainiko.workers.dev/";
export const LEGACY_MODEL_HINT = "openai/gpt-oss-20b";
export const REQUEST_TIMEOUT_MS = 45000;
export const MAX_DAYS = 14;
export const MAX_EXERCISES_PER_DAY = 12;

const SYSTEM_PROMPT = [
  "You are an evidence-informed facial wellness coach.",
  "Select exercises ONLY by the provided library id.",
  "Never invent exercises, ids, facial measurements, numerical scores, or medical claims.",
  "Respect the user's safety restrictions, daily time, and weekly frequency.",
  "Do not promise fat loss, bone change, permanent reshaping, detoxification, or treatment of medical conditions.",
  "Return JSON only."
].join(" ");

/** Minimal projection of the library that the model may see. */
export function projectLibraryForPrompt(library) {
  const list = Array.isArray(library) ? library : [];
  return list.map((exercise) => ({
    id: String(exercise.id),
    name: String(exercise.name || ""),
    category: String(exercise.category || ""),
    targetAreas: Array.isArray(exercise.targetAreas) ? exercise.targetAreas.map(String) : [],
    difficulty: String(exercise.difficulty || "")
  }));
}

/** The eight survey fields that actually influence selection (Section 22.3 A). */
export function buildSurveyContext(profile = {}) {
  return {
    primaryGoal: profile.primaryGoal || profile.mainGoal || "Overall wellness",
    secondaryGoal: profile.secondaryGoal || profile.biggestConcern || "",
    targetAreas: profile.targetAreas || "",
    preferredIntensity: profile.preferredIntensity || "gentle",
    dailyTime: profile.dailyTime ?? 5,
    weeklyFrequency: profile.weeklyFrequency ?? 4,
    comfortRestrictions: profile.comfortRestrictions || "None",
    exercisePreferences: profile.exercisePreferences || ""
  };
}

/** Only validated, supported scan data is forwarded (Section 22.3 B). */
export function buildScanContext(scan, expectedMeasurementVersion) {
  const supported = Boolean(
    scan
    && scan.validationStatus === "valid"
    && (!expectedMeasurementVersion || scan.measurementVersion === expectedMeasurementVersion)
  );
  if (!supported) {
    return { note: "No supported validated scan measurement is available. Do not infer or invent facial measurements." };
  }
  return {
    measurementVersion: scan.measurementVersion || null,
    repeatability: scan.repeatability ? { level: scan.repeatability.level ?? null, label: scan.repeatability.label ?? null } : null,
    classification: scan.classification || null,
    ratios: scan.ratios || null,
    asymmetryPercentOfCheekWidth: scan.asymmetry?.zonePercent || null,
    limitations: Array.isArray(scan.limitations) ? scan.limitations : []
  };
}

export function buildRoutineRequest({ profile, history = {}, scan = null, library = [], expectedMeasurementVersion = null }) {
  const eligibleIds = (Array.isArray(library) ? library : []).map((exercise) => String(exercise.id));
  return {
    contractVersion: AI_CONTRACT_VERSION,
    // Compatibility hint only. Never authoritative.
    model: LEGACY_MODEL_HINT,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          contractVersion: AI_CONTRACT_VERSION,
          survey: buildSurveyContext(profile),
          history: {
            discomfortExerciseIds: Array.isArray(history.discomfortExerciseIds) ? history.discomfortExerciseIds.slice(0, 20) : [],
            tooDifficult: Array.isArray(history.tooDifficult) ? history.tooDifficult.slice(0, 20) : [],
            requestedFocus: history.requestedFocus || null
          },
          scan: buildScanContext(scan, expectedMeasurementVersion),
          exerciseLibrary: projectLibraryForPrompt(library),
          requestedSchema: {
            programTitle: "string",
            summary: "string",
            days: [{ dayNumber: "number", focus: "string", exercises: [{ exerciseId: "one of the provided ids" }] }]
          },
          allowedExerciseIds: eligibleIds
        })
      }
    ],
    response_format: { type: "json_object" }
  };
}

/** Accepts OpenAI-compatible payloads and returns raw model text. */
export function extractModelContent(payload) {
  if (payload == null) return null;
  if (typeof payload === "string") return payload;
  const choice = payload.choices?.[0];
  if (typeof choice?.message?.content === "string") return choice.message.content;
  if (typeof payload.content === "string") return payload.content;
  if (typeof choice?.text === "string") return choice.text;
  if (payload.days || payload.programTitle) return JSON.stringify(payload);
  return null;
}

export function parseRoutineJson(content) {
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("empty-model-response");
  }
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    throw new Error("malformed-model-json");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("malformed-model-json");
  return parsed;
}

/**
 * Structural validation before sanitisation. Returns { ok, errors, candidate }.
 * It never repairs missing data and never invents an exercise.
 */
export function validateCandidate(candidate, allowedIds) {
  const allowed = new Set((Array.isArray(allowedIds) ? allowedIds : []).map(String));
  const errors = [];
  if (!candidate || typeof candidate !== "object") return { ok: false, errors: ["not-an-object"] };
  if (!Array.isArray(candidate.days) || !candidate.days.length) return { ok: false, errors: ["no-days"] };
  if (candidate.days.length > MAX_DAYS) errors.push("too-many-days");

  const days = candidate.days.map((day, index) => {
    const exercises = (Array.isArray(day?.exercises) ? day.exercises : [])
      .map((exercise) => {
        const id = String(exercise?.exerciseId || exercise?.id || "");
        if (!allowed.has(id)) {
          errors.push(`unknown-exercise:${id || "missing"}`);
          return null;
        }
        return id;
      })
      .filter(Boolean)
      .slice(0, MAX_EXERCISES_PER_DAY);
    if (!exercises.length) errors.push(`empty-day:${index + 1}`);
    return {
      dayNumber: Number(day?.dayNumber) || index + 1,
      focus: typeof day?.focus === "string" ? day.focus.slice(0, 160) : "Daily practice",
      exercises: exercises.map((id) => ({ exerciseId: id })),
      exerciseIds: exercises
    };
  });

  if (!days.some((day) => day.exerciseIds.length)) errors.push("no-known-exercises");
  return { ok: errors.length === 0, errors, candidate: { programTitle: candidate.programTitle, summary: candidate.summary, days } };
}

/**
 * Fetches one generation attempt. Never retries silently and never hides a
 * provider failure: the caller decides between a fallback routine and an error.
 */
export async function requestRoutine({ fetchImpl = globalThis.fetch, body, endpoint = WORKER_ENDPOINT, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== "function") return { ok: false, status: 0, error: "fetch-unavailable" };
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller?.signal
    });
    if (!response?.ok) {
      return { ok: false, status: Number(response?.status) || 0, error: `http-${Number(response?.status) || 0}` };
    }
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      return { ok: false, status: response.status, error: "invalid-json-envelope" };
    }
    return { ok: true, status: response.status, payload };
  } catch (error) {
    const aborted = error?.name === "AbortError";
    return { ok: false, status: 0, error: aborted ? "timeout" : "network-error" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * End-to-end helper: build, request, parse, validate.
 * Returns { ok, candidate, errors, error } and never throws for network issues.
 */
export async function generateRoutine({ profile, history, scan, library, allowedIds, expectedMeasurementVersion, fetchImpl } = {}) {
  const body = buildRoutineRequest({ profile, history, scan, library, expectedMeasurementVersion });
  const response = await requestRoutine({ fetchImpl, body });
  if (!response.ok) return { ok: false, error: response.error, status: response.status };
  let content;
  try {
    content = extractModelContent(response.payload);
  } catch (error) {
    return { ok: false, error: "invalid-envelope" };
  }
  let candidate;
  try {
    candidate = parseRoutineJson(content);
  } catch (error) {
    return { ok: false, error: error.message || "malformed-model-json" };
  }
  const validation = validateCandidate(candidate, allowedIds);
  if (!validation.ok) return { ok: false, error: "validation-failed", errors: validation.errors };
  return { ok: true, candidate: validation.candidate, errors: [] };
}

const api = {
  AI_CONTRACT_VERSION,
  WORKER_ENDPOINT,
  LEGACY_MODEL_HINT,
  REQUEST_TIMEOUT_MS,
  MAX_DAYS,
  MAX_EXERCISES_PER_DAY,
  projectLibraryForPrompt,
  buildSurveyContext,
  buildScanContext,
  buildRoutineRequest,
  extractModelContent,
  parseRoutineJson,
  validateCandidate,
  requestRoutine,
  generateRoutine
};

if (typeof window !== "undefined") window.DebloatAIContract = api;
