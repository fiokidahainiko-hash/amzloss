import assert from "node:assert/strict";
import test from "node:test";
import {
  EXERCISE_LIBRARY, normalizeProfile, getEligibleExercises, selectExercises,
  calculateRoutineDuration, buildFallbackRoutine, adaptFromFeedback, sanitizeRoutine
} from "./exercise-engine.mjs";

const planIds = (routine) => routine.days.flatMap((day) => day.exercises.map((exercise) => exercise.id));

const PROFILES = {
  A: { mainGoal: "Defined Jawline", biggestConcern: "Soft Jawline", targetAreas: "Jawline & jaw tension", preferredIntensity: "Gentle", dailyTime: "5 mins", weeklyFrequency: "4", comfortRestrictions: "None", exercisePreferences: "Guided movement" },
  B: { mainGoal: "Slimmer Face", biggestConcern: "Puffy Cheeks", targetAreas: "Cheeks", preferredIntensity: "Gentle", dailyTime: "5 mins", weeklyFrequency: "4", comfortRestrictions: "None", exercisePreferences: "Self-care & massage" },
  C: { mainGoal: "Reduce Puffiness", targetAreas: "Under-eye & eye rest", preferredIntensity: "Very gentle", dailyTime: "2 mins", weeklyFrequency: "3", comfortRestrictions: "None", exercisePreferences: "Relaxation-focused" },
  D: { mainGoal: "Overall wellness", targetAreas: "Overall balance", preferredIntensity: "Moderate", dailyTime: "10 mins", weeklyFrequency: "5", comfortRestrictions: "None", exercisePreferences: "Guided movement" },
  E: { mainGoal: "Defined Jawline", targetAreas: "Jawline & jaw tension", preferredIntensity: "Gentle", dailyTime: "5 mins", weeklyFrequency: "4", comfortRestrictions: "Jaw clicking or pain" },
  F: { mainGoal: "Improve Symmetry", targetAreas: "Neck & posture", preferredIntensity: "Gentle", dailyTime: "5 mins", weeklyFrequency: "4", comfortRestrictions: "Neck pain or dizziness" },
  G: { mainGoal: "Slimmer Face", targetAreas: "Cheeks", preferredIntensity: "Gentle", dailyTime: "5 mins", weeklyFrequency: "4", comfortRestrictions: "Recent facial procedure" },
  H: { mainGoal: "Defined Jawline", targetAreas: "Jawline & jaw tension", preferredIntensity: "Gentle", dailyTime: "5 mins", weeklyFrequency: "4", comfortRestrictions: "None" }
};

test("library entries contain safety, evidence, instructions, and review metadata", () => {
  assert.ok(EXERCISE_LIBRARY.length >= 8);
  for (const exercise of EXERCISE_LIBRARY) {
    assert.ok(exercise.id && exercise.name && exercise.category);
    assert.ok(Array.isArray(exercise.steps) && exercise.steps.length >= 3);
    assert.ok(exercise.startingPosition && exercise.breathing && exercise.safety);
    assert.ok(exercise.evidence && exercise.difficulty && exercise.durationSeconds);
    assert.ok(exercise.contraindications && exercise.easierModification && exercise.reviewStatus);
    assert.match(exercise.reviewStatus, /awaiting qualified review/);
  }
});

test("profiles A-H all generate non-empty approved plans", () => {
  for (const [key, profile] of Object.entries(PROFILES)) {
    const routine = buildFallbackRoutine(profile);
    assert.ok(routine.days.length >= 1, `${key} has no days`);
    assert.ok(planIds(routine).length >= 1, `${key} has no exercises`);
    assert.ok(planIds(routine).every((id) => EXERCISE_LIBRARY.some((exercise) => exercise.id === id)), `${key} used an unknown id`);
  }
});

test("goals and target areas produce different exercise IDs", () => {
  const jaw = planIds(buildFallbackRoutine(PROFILES.A));
  const cheek = planIds(buildFallbackRoutine(PROFILES.B));
  const selfCare = planIds(buildFallbackRoutine(PROFILES.C));
  assert.notDeepEqual(jaw, cheek);
  assert.notDeepEqual(jaw, selfCare);
});

test("preferred intensity changes selection", () => {
  const veryGentle = planIds(buildFallbackRoutine({ ...PROFILES.A, preferredIntensity: "Very gentle" }));
  const gentle = planIds(buildFallbackRoutine({ ...PROFILES.A, preferredIntensity: "Gentle" }));
  assert.notDeepEqual(veryGentle, gentle);
});

test("routine duration fits the requested daily time", () => {
  for (const key of ["A", "B", "C", "D"]) {
    const profile = normalizeProfile(PROFILES[key]);
    const routine = buildFallbackRoutine(PROFILES[key]);
    for (const day of routine.days) {
      assert.ok(day.durationSeconds <= profile.dailyTime * 60, `${key} exceeded ${profile.dailyTime} minutes (${day.durationSeconds}s)`);
    }
    assert.equal(routine.days.length, profile.weeklyFrequency);
  }
});

test("two-minute plans stay within 120 seconds and do not pad", () => {
  const routine = buildFallbackRoutine(PROFILES.C);
  assert.ok(routine.days[0].durationSeconds <= 120);
  assert.ok(routine.days[0].exercises.length >= 1);
});

test("weekly frequency controls the number of scheduled days", () => {
  assert.equal(buildFallbackRoutine(PROFILES.A).days.length, 4);
  assert.equal(buildFallbackRoutine({ ...PROFILES.A, weeklyFrequency: "2" }).days.length, 2);
  assert.equal(buildFallbackRoutine({ ...PROFILES.A, weeklyFrequency: "5" }).days.length, 5);
});

test("safety restrictions exclude jaw exercises", () => {
  const plan = buildFallbackRoutine(PROFILES.E);
  assert.ok(plan.days[0].exercises.every((exercise) => !exercise.targetAreas.includes("jaw")));
  assert.ok(plan.safetyNotes.some((note) => /qualified dental|healthcare professional/i.test(note)));
});

test("safety restrictions exclude neck exercises", () => {
  const plan = buildFallbackRoutine(PROFILES.F);
  assert.ok(plan.days[0].exercises.every((exercise) => !exercise.targetAreas.includes("neck")));
});

test("recent procedures exclude massage and jaw work", () => {
  const plan = buildFallbackRoutine(PROFILES.G);
  assert.ok(plan.days[0].exercises.every((exercise) => !exercise.category.includes("massage") && !exercise.targetAreas.includes("jaw")));
  assert.ok(plan.safetyNotes.some((note) => /treating professional/i.test(note)));
});

test("feedback and goal change alter the next plan", () => {
  const initial = planIds(buildFallbackRoutine(PROFILES.H));
  const changed = planIds(adaptFromFeedback({ requestedFocus: "cheek", completedSessions: 6 }, PROFILES.H));
  assert.notDeepEqual(initial, changed);
  const avoided = planIds(buildFallbackRoutine(PROFILES.H, { discomfortExerciseIds: [initial[0]] }));
  assert.ok(!avoided.includes(initial[0]));
});

test("missing optional answers do not break generation", () => {
  const profile = normalizeProfile({});
  assert.equal(profile.dailyTime, 5);
  assert.ok(buildFallbackRoutine({}).days.length >= 1);
});

test("sanitizeRoutine rejects unknown, blocked, and malformed AI exercises", () => {
  const candidate = {
    programTitle: "AI plan",
    days: [{
      dayNumber: 1,
      focus: "Focus",
      exercises: [
        { exerciseId: "not-a-real-exercise" },
        { exerciseId: "jaw-relax-breath" },
        { exerciseId: "facial-reset-breath" }
      ]
    }]
  };
  const restricted = sanitizeRoutine(candidate, PROFILES.E);
  assert.ok(restricted, "allowed non-jaw exercises should remain");
  assert.ok(!planIds(restricted).includes("jaw-relax-breath"), "jaw exercise should be blocked for a jaw-pain profile");
  assert.ok(planIds(restricted).includes("facial-reset-breath"));

  const allowed = sanitizeRoutine(candidate, PROFILES.A);
  const ids = planIds(allowed);
  assert.ok(ids.includes("jaw-relax-breath"));
  assert.ok(!ids.includes("not-a-real-exercise"));
  assert.ok(allowed.days[0].exercises[0].steps.length >= 3, "library instructions must be preserved");

  assert.equal(sanitizeRoutine({ days: [{ exercises: [{ exerciseId: "unknown" }] }] }, PROFILES.A), null);
});

test("duration calculator includes sets, rest, and transitions", () => {
  const exercise = { durationSeconds: 30, sets: 2, restSeconds: 10 };
  assert.equal(calculateRoutineDuration([exercise]), 30 * 2 + 10 + 15);
});

test("eligible exercises exclude restrictions and discomfort IDs", () => {
  const eligible = getEligibleExercises(PROFILES.E, { discomfortExerciseIds: ["facial-reset-breath"] });
  assert.ok(eligible.every((exercise) => !exercise.targetAreas.includes("jaw")));
  assert.ok(eligible.every((exercise) => exercise.id !== "facial-reset-breath"));
});

test("selectExercises returns ranked eligible exercises only", () => {
  const selected = selectExercises(PROFILES.A);
  assert.ok(selected.length > 0);
  assert.ok(selected.every((exercise) => EXERCISE_LIBRARY.some((entry) => entry.id === exercise.id)));
});
