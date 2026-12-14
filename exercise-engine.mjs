const safetyStop = "Stop immediately for pain, dizziness, worsening discomfort, numbness, or unexpected symptoms.";

export const EXERCISE_LIBRARY = Object.freeze([
  { id: "jaw-relax-breath", name: "Jaw Relaxation Breathing", category: "jaw relaxation", targetAreas: ["jaw", "tension"], purpose: "Reduce habitual jaw tension through relaxed breathing.", evidence: "functional or relaxation support", difficulty: "very gentle", intensity: "gentle", startingPosition: "Sit upright with shoulders relaxed and teeth slightly apart.", steps: ["Rest the tongue softly behind the upper front teeth.", "Breathe in through the nose for four counts.", "Breathe out slowly for six counts while letting the jaw hang comfortably."], breathing: "Inhale for four counts and exhale for six.", durationSeconds: 60, repetitions: 4, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: ["jaw pain", "locking", "recent dental procedure without clearance"], easierModification: "Use three comfortable breaths.", alternatives: ["facial-reset-breath"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "General relaxation practice; not a treatment claim.", zone: "jaw" },
  { id: "facial-reset-breath", name: "Facial Reset Breathing", category: "facial relaxation", targetAreas: ["overall", "tension"], purpose: "Create a brief relaxed facial baseline.", evidence: "general self-care", difficulty: "very gentle", intensity: "very gentle", startingPosition: "Sit or stand comfortably with the head balanced over the shoulders.", steps: ["Soften the forehead and cheeks.", "Let the lips rest without clenching.", "Take slow, quiet breaths while noticing tension release."], breathing: "Breathe normally; lengthen only the exhale if comfortable.", durationSeconds: 60, repetitions: 5, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: [], easierModification: "Take two breaths.", alternatives: ["jaw-relax-breath"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "General self-care; not a cosmetic treatment.", zone: "cheek" },
  { id: "cheek-mobility", name: "Gentle Cheek Mobility", category: "cheek mobility", targetAreas: ["cheeks"], purpose: "Move the cheek muscles gently without force.", evidence: "limited evidence for cosmetic outcomes", difficulty: "gentle", intensity: "gentle", startingPosition: "Sit upright and keep the jaw loose.", steps: ["Make a small, comfortable closed-mouth smile.", "Hold for two seconds without clenching.", "Release fully and repeat slowly."], breathing: "Breathe normally.", durationSeconds: 45, repetitions: 6, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: ["facial pain", "jaw pain"], easierModification: "Use a neutral face and simply soften the cheeks.", alternatives: ["facial-reset-breath"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "Gentle mobility only; does not reshape the face.", zone: "cheek" },
  { id: "neck-range", name: "Comfortable Neck Mobility", category: "neck mobility", targetAreas: ["neck", "posture"], purpose: "Support comfortable neck movement and body awareness.", evidence: "general self-care", difficulty: "gentle", intensity: "gentle", startingPosition: "Sit tall with both feet supported and shoulders down.", steps: ["Turn the head a small distance to one side.", "Return to centre, then repeat on the other side.", "Stay within a pain-free range and avoid forcing the end position."], breathing: "Breathe normally.", durationSeconds: 60, repetitions: 4, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: ["neck pain", "dizziness", "recent neck procedure without clearance"], easierModification: "Use smaller movements with the eyes looking forward.", alternatives: ["posture-reset"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "General mobility; not treatment for neck conditions.", zone: "neck" },
  { id: "posture-reset", name: "Posture Reset", category: "posture and alignment", targetAreas: ["posture", "neck"], purpose: "Practice a comfortable head-and-shoulder alignment.", evidence: "general self-care", difficulty: "very gentle", intensity: "very gentle", startingPosition: "Sit or stand with feet grounded and arms relaxed.", steps: ["Imagine the crown of the head floating upward.", "Draw the shoulders gently down and back without pinching.", "Hold briefly, then release completely."], breathing: "Take one easy breath during each hold.", durationSeconds: 45, repetitions: 5, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: [], easierModification: "Practice for two breaths only.", alternatives: ["neck-range"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "Posture awareness; does not alter facial structure.", zone: "neck" },
  { id: "temple-self-care", name: "Light Temple Self-Care", category: "gentle facial self-massage", targetAreas: ["tension", "overall"], purpose: "Provide a light, non-invasive relaxation pause.", evidence: "general self-care", difficulty: "very gentle", intensity: "very gentle", startingPosition: "Wash hands and sit comfortably.", steps: ["Place fingertips lightly at the temples, never over the eyes.", "Make tiny circles with minimal pressure.", "Stop if the skin, head, or jaw feels uncomfortable."], breathing: "Breathe normally.", durationSeconds: 45, repetitions: 6, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: ["headache triggered by touch", "skin irritation", "recent procedure without clearance"], easierModification: "Rest hands in the lap and use breathing only.", alternatives: ["facial-reset-breath"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "Self-care only; not lymphatic or medical treatment.", zone: "cheek" },
  { id: "under-eye-rest", name: "Under-Eye Rest Break", category: "under-eye self-care", targetAreas: ["under-eye", "overall"], purpose: "Reduce visual strain through a gentle rest break.", evidence: "general self-care", difficulty: "very gentle", intensity: "very gentle", startingPosition: "Sit comfortably and keep hands away from the eyes.", steps: ["Look at a distant point for several seconds.", "Close the eyes softly without squeezing.", "Open them and blink naturally."], breathing: "Breathe normally.", durationSeconds: 45, repetitions: 4, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: ["eye pain", "vision changes"], easierModification: "Simply look away from the screen.", alternatives: ["facial-reset-breath"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "Self-care; does not remove under-eye bags or swelling.", zone: "eye" },
  { id: "jaw-posture", name: "Jaw-Neck Alignment Check", category: "posture and alignment", targetAreas: ["jaw", "neck", "posture"], purpose: "Notice relaxed alignment without clenching or resistance.", evidence: "functional or relaxation support", difficulty: "gentle", intensity: "gentle", startingPosition: "Sit tall with the jaw relaxed and teeth apart.", steps: ["Check that the chin is not pushed forward.", "Lengthen the back of the neck gently.", "Hold for one comfortable breath, then release."], breathing: "Breathe normally.", durationSeconds: 45, repetitions: 5, sets: 1, restSeconds: 0, safety: safetyStop, contraindications: ["jaw pain", "locking", "neck pain"], easierModification: "Use a supported seated position.", alternatives: ["posture-reset"], origin: "existing-library", reviewStatus: "awaiting qualified review", source: "Alignment awareness; not a jawline reshaping method.", zone: "jaw" }
]);

/**
 * Deterministic generation eligibility (D31 ruling, Section 22.4).
 *
 * Default is DENY. A record only becomes generatable when it is either one of
 * the original eight library entries, or an expert-derived entry that carries
 * an explicit, attributable professional approval. Missing metadata never
 * grants eligibility.
 */
export function isGenerationEligible(entry) {
  if (!entry || !entry.id) return false;
  if (entry.reviewStatus === "prohibited" || entry.reviewStatus === "rejected") return false;
  if (entry.origin === "existing-library") return true;
  return entry.origin === "expert-derived"
    && entry.reviewStatus === "approved"
    && Boolean(entry.reviewedBy)
    && Boolean(entry.reviewedAt);
}

export function getGenerationEligibleIds() {
  return EXERCISE_LIBRARY.filter(isGenerationEligible).map((entry) => entry.id);
}

export function getEligibleLibrary() {
  return EXERCISE_LIBRARY.filter(isGenerationEligible);
}

const minutes = (value, fallback = 5) => { const match = String(value ?? "").match(/\d+/); return match ? Number(match[0]) : fallback; };

export function normalizeProfile(profile = {}) {
  return {
    primaryGoal: profile.primaryGoal || profile.mainGoal || "Overall wellness",
    secondaryGoal: profile.secondaryGoal || profile.biggestConcern || "",
    targetAreas: profile.targetAreas || profile.biggestConcern || profile.targetShape || "",
    expectedOutcome: profile.expectedOutcome || "comfortable self-care",
    preferredIntensity: profile.preferredIntensity || "gentle",
    dailyTime: minutes(profile.dailyTime, 5),
    weeklyFrequency: Number(profile.weeklyFrequency) || 4,
    exercisePreferences: profile.exercisePreferences || "guided movement",
    comfortRestrictions: profile.comfortRestrictions || "",
    previousRoutineExperience: profile.previousRoutineExperience || "beginner",
    sleepPattern: profile.sleepPattern || "",
    hydrationPattern: profile.hydrationPattern || "",
    saltyMealFrequency: profile.saltyMealFrequency || "",
    appearancePattern: profile.appearancePattern || ""
  };
}

function restrictionText(profile) {
  return `${profile.comfortRestrictions} ${profile.secondaryGoal}`.toLowerCase();
}

function blocked(exercise, profile) {
  const restrictions = restrictionText(profile);
  if (/(jaw pain|jaw clicking|clicking|locking|tmj|dental)/.test(restrictions) && exercise.targetAreas.includes("jaw")) return true;
  if (/(neck pain|neck injury|dizziness)/.test(restrictions) && exercise.targetAreas.includes("neck")) return true;
  if (/(procedure|surgery|injection|filler)/.test(restrictions) && (exercise.category.includes("massage") || exercise.targetAreas.includes("jaw"))) return true;
  if (/(eye pain|vision change)/.test(restrictions) && exercise.targetAreas.includes("under-eye")) return true;
  return false;
}

function relevanceScore(exercise, profile) {
  const text = `${profile.primaryGoal} ${profile.secondaryGoal} ${profile.targetAreas} ${profile.exercisePreferences}`.toLowerCase();
  let score = 0;
  exercise.targetAreas.forEach((area) => { if (text.includes(area)) score += 2; });
  exercise.category.split(/\s+/).forEach((word) => { if (word.length > 3 && text.includes(word)) score += 1; });
  return score;
}

function intensityScore(exercise, profile) {
  const preference = profile.preferredIntensity.toLowerCase();
  if (preference.startsWith("very")) return exercise.difficulty.startsWith("very") ? 3 : exercise.difficulty === "gentle" ? 1 : 0;
  if (preference.startsWith("gentle")) return exercise.difficulty === "gentle" ? 3 : exercise.difficulty.startsWith("very") ? 2 : 0;
  return exercise.difficulty === "gentle" ? 2 : 1;
}

function rankExercises(profile, history = {}) {
  const avoided = new Set(history.discomfortExerciseIds || []);
  const eligible = EXERCISE_LIBRARY.filter((exercise) => isGenerationEligible(exercise) && !blocked(exercise, profile) && !avoided.has(exercise.id));
  return eligible
    .map((exercise) => ({ exercise, score: relevanceScore(exercise, profile) * 3 + intensityScore(exercise, profile) }))
    .sort((first, second) => second.score - first.score)
    .map((entry) => entry.exercise);
}

export function getEligibleExercises(profileInput, history = {}) {
  return rankExercises(normalizeProfile(profileInput), history);
}

export function selectExercises(profileInput, history = {}) {
  const profile = normalizeProfile(profileInput);
  const ranked = rankExercises(profile, history);
  const limit = profile.dailyTime <= 2 ? 4 : profile.dailyTime <= 5 ? 6 : 8;
  return ranked.slice(0, limit);
}

export function calculateRoutineDuration(exercises) {
  return exercises.reduce((total, exercise) => {
    const sets = Number(exercise.sets) || 1;
    const rest = Number(exercise.restSeconds) || 0;
    return total + (Number(exercise.durationSeconds) || 60) * sets + rest * Math.max(0, sets - 1) + 15;
  }, 0);
}

export function buildFallbackRoutine(profileInput, history = {}) {
  const profile = normalizeProfile(profileInput);
  const limit = profile.dailyTime * 60;
  const ranked = rankExercises(profile, history);
  const ordered = limit <= 180 ? [...ranked].sort((first, second) => first.durationSeconds - second.durationSeconds) : ranked;
  const chosen = [];
  for (const exercise of ordered) {
    if (calculateRoutineDuration([...chosen, exercise]) <= limit) chosen.push(exercise);
  }
  if (!chosen.length) {
    const shortest = [...ranked].sort((first, second) => first.durationSeconds - second.durationSeconds)[0] || EXERCISE_LIBRARY[0];
    chosen.push(shortest);
  }
  const durationSeconds = calculateRoutineDuration(chosen);
  const safetyNotes = [safetyStop];
  const restrictions = restrictionText(profile);
  if (/(jaw pain|clicking|locking|tmj)/.test(restrictions)) safetyNotes.push("Jaw pain, clicking, locking, or limited opening should be assessed by a qualified dental or healthcare professional before facial exercises.");
  if (/(procedure|surgery|injection|filler)/.test(restrictions)) safetyNotes.push("Follow your treating professional's clearance and instructions before resuming facial exercises.");
  if (/(neck pain|dizziness)/.test(restrictions)) safetyNotes.push("Neck pain or dizziness should be assessed by a qualified healthcare professional before neck mobility practice.");
  const days = Array.from({ length: Math.max(1, Math.min(7, profile.weeklyFrequency)) }, (_, index) => ({
    dayNumber: index + 1,
    focus: index === 0 ? profile.primaryGoal : "Gentle recovery and consistency",
    durationSeconds,
    duration: `${Math.max(1, Math.round(durationSeconds / 60))} minutes`,
    exercises: chosen.map((exercise) => ({ ...exercise }))
  }));
  return {
    programTitle: `Personal ${profile.dailyTime}-Minute Wellness Plan`,
    summary: `Built for ${profile.primaryGoal.toLowerCase()} with ${profile.preferredIntensity} activities within your ${profile.dailyTime}-minute daily time.`,
    selectedReason: "Exercises were selected from the approved library, ranked by your goal and preferred intensity, and filtered against your stated restrictions.",
    safetyNotes,
    evidenceNote: "Facial wellness exercises may support relaxation or general self-care. They are not proven to reshape bone, remove facial fat, or treat medical conditions.",
    durationDays: days.length,
    weeklyFrequency: profile.weeklyFrequency,
    days
  };
}

export function sanitizeRoutine(candidate, profileInput, history = {}) {
  const profile = normalizeProfile(profileInput);
  const allowed = new Set(getEligibleExercises(profile, history).map((exercise) => exercise.id));
  const library = new Map(getEligibleLibrary().map((exercise) => [exercise.id, exercise]));
  const days = (Array.isArray(candidate?.days) ? candidate.days : []).map((day, index) => {
    const exercises = (Array.isArray(day?.exercises) ? day.exercises : [])
      .map((exercise) => {
        const id = exercise?.exerciseId || exercise?.id;
        return allowed.has(id) ? library.get(id) : null;
      })
      .filter(Boolean);
    const computedSeconds = calculateRoutineDuration(exercises);
    return {
      dayNumber: Number(day?.dayNumber) || index + 1,
      focus: String(day?.focus || "Daily practice"),
      durationSeconds: computedSeconds,
      duration: `${Math.max(1, Math.round(computedSeconds / 60))} minutes`,
      exercises
    };
  }).filter((day) => day.exercises.length).slice(0, 14);
  if (!days.length) return null;
  return {
    ...candidate,
    programTitle: String(candidate?.programTitle || "Personal Wellness Plan"),
    summary: String(candidate?.summary || ""),
    durationDays: days.length,
    days
  };
}

export function adaptFromFeedback(history = {}, profileInput = {}) {
  const profile = normalizeProfile(profileInput);
  const focusAreas = { cheek: "cheeks", cheeks: "cheeks", jaw: "jaw", "under-eye": "under-eye", eye: "under-eye", neck: "neck", overall: "overall" };
  const focus = focusAreas[String(history.requestedFocus || "").toLowerCase()];
  if (focus) profile.targetAreas = `${profile.targetAreas} ${focus}`;
  return buildFallbackRoutine(profile, { discomfortExerciseIds: history.discomfortExerciseIds || [], tooDifficult: history.tooDifficult || [] });
}

const api = { EXERCISE_LIBRARY, isGenerationEligible, getGenerationEligibleIds, getEligibleLibrary, normalizeProfile, getEligibleExercises, selectExercises, calculateRoutineDuration, buildFallbackRoutine, adaptFromFeedback, sanitizeRoutine };
if (typeof window !== "undefined") window.DebloatExerciseEngine = api;
