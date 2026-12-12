import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateMeasurements, assessCamera, assessPose, classifyFaceShape, isNeutralExpression,
  isUniqueFrame, jawlineMeasurements, medianAbsoluteDeviation, normalizeLandmarks, pairedDeviationFromPairs,
  rejectOutliers, validLandmarks, isValidScanResult, validateRoutinePayload, providerFallback, resultsDisplayState
} from "./facial-analysis.mjs";
import { MEASUREMENT_VERSION } from "./guided-scan.mjs";

const fixture = () => Array.from({ length: 500 }, () => ({ x: 0.5, y: 0.5 }));

test("normalizes coordinates using actual video dimensions", () => {
  const result = normalizeLandmarks([{ x: 0.5, y: 0.25 }], 1280, 720);
  assert.deepEqual(result[0], { x: 640, y: 180, z: 0 });
});
test("rejects missing and invalid landmarks", () => {
  assert.equal(validLandmarks([]), false);
  const points = fixture(); points[1] = { x: 2, y: 0.5 };
  assert.equal(validLandmarks(points), false);
});
test("rejects excessive head roll", () => {
  const points = fixture(); points[33] = { x: 0.4, y: 0.4 }; points[263] = { x: 0.6, y: 0.6 };
  assert.equal(assessPose(points).valid, false);
});
test("checks camera resolution and lighting", () => {
  assert.equal(assessCamera({ width: 640, height: 480, brightness: 120 }).valid, true);
  assert.equal(assessCamera({ width: 320, height: 240, brightness: 120 }).resolutionValid, false);
  assert.equal(assessCamera({ width: 640, height: 480, brightness: 20 }).lightingValid, false);
});
test("detects neutral expression and unique decoded frames", () => {
  assert.equal(isNeutralExpression(1.04, 1), true);
  assert.equal(isNeutralExpression(1.2, 1), false);
  assert.equal(isUniqueFrame(2, 1), true);
  assert.equal(isUniqueFrame(1, 1), false);
});
test("rejects extreme outliers and computes MAD", () => {
  assert.deepEqual(rejectOutliers([10, 10, 11, 10, 100]), [10, 10, 11, 10]);
  assert.equal(medianAbsoluteDeviation([10, 10, 11, 10]), 0);
});
test("aggregates raw ratios and deviations without face-shape voting or scores", () => {
  const frames = [1, 2, 3].map((value) => ({
    ratios: { jawToCheekWidth: value / 10 },
    asymmetry: { zones: { eyes: value / 100 } }
  }));
  const result = aggregateMeasurements(frames);
  assert.equal(result.measurementVersion, MEASUREMENT_VERSION);
  assert.equal(result.ratios.jawToCheekWidth, 0.2);
  assert.equal(result.asymmetry.zones.eyes, 0.02);
  assert.ok(Math.abs(result.variability.ratioMad - 0.1) < 1e-9);
  assert.equal("symmetryScore" in result, false);
  assert.equal("zoneScores" in result, false);
});
test("returns qualified uncertainty near face-shape boundary", () => {
  const borderline = classifyFaceShape({ faceLength: 15, foreheadWidth: 10, upperFaceWidth: 10, cheekWidth: 10, jawWidth: 10 });
  assert.equal(borderline.confidence, "none");
  assert.match(borderline.label, /not reliably classifiable/i);
  const longer = classifyFaceShape({ faceLength: 17, foreheadWidth: 10, upperFaceWidth: 10, cheekWidth: 10, jawWidth: 10 });
  assert.equal(longer.confidence, "low");
  assert.equal(longer.tendency, "longer");
});
test("supports raw pair deviation and jawline geometry", () => {
  const level = pairedDeviationFromPairs([[{ x: 0.4, y: 0.5 }, { x: 0.6, y: 0.5 }]], 0.5);
  assert.equal(level.medianDeviation, 0);
  assert.equal(level.unit, "normalized-coordinate-fraction");
  const points = fixture(); points[172] = { x: 0.4, y: 0.8 }; points[397] = { x: 0.6, y: 0.8 }; points[1] = { x: 0.5, y: 0.4 }; points[152] = { x: 0.5, y: 0.9 };
  assert.ok(Math.abs(jawlineMeasurements(points).jawWidth - 0.2) < Number.EPSILON);
});

test("scan result persistence, completion, and missing-data rendering require validation", () => {
  const valid = { scanId: "scan-1", timestamp: "2026-01-01", algorithmVersion: "3.0.0", measurementVersion: MEASUREMENT_VERSION, validationStatus: "valid", acceptedFrameCount: 30 };
  assert.equal(isValidScanResult(valid), true);
  assert.equal(isValidScanResult({ ...valid, measurementVersion: "2.0.0" }), false, "old measurement formats are not rendered as current");
  assert.equal(resultsDisplayState({}), "unavailable");
});
test("routine payload validation rejects malformed AI output", () => {
  assert.equal(validateRoutinePayload({ programTitle: "Plan", days: [{ dayNumber: 1, exercises: [] }] }), true);
  assert.equal(validateRoutinePayload({ programTitle: "Plan", days: [{ dayNumber: 2, exercises: [] }] }), false);
});
test("provider fallback preserves order and reaches the next provider", async () => {
  const calls = [];
  const result = await providerFallback([async () => { calls.push("groq"); throw new Error("offline"); }, async () => { calls.push("openrouter"); return "routine"; }]);
  assert.deepEqual(calls, ["groq", "openrouter"]);
  assert.equal(result, "routine");
});

// Browser-only integration coverage still required manually: getUserMedia, MediaPipe,
// real lighting/sharpness, mobile browser playback, DOM Results rendering, CSS breakpoints,
// Worker provider failure/fallback, and reference-measured face-shape accuracy.
