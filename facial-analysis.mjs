import { MEASUREMENT_VERSION, classifyFacialShapeGeometry } from "./guided-scan.mjs";

const REQUIRED_LANDMARKS = [1, 10, 33, 61, 105, 152, 172, 234, 263, 291, 332, 397, 454];

export function normalizeLandmarks(landmarks, width, height) {
  if (!Array.isArray(landmarks) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return landmarks.map((point) => ({ x: point.x * width, y: point.y * height, z: Number.isFinite(point.z) ? point.z * width : 0 }));
}

export function validLandmarks(landmarks) {
  return Array.isArray(landmarks) && REQUIRED_LANDMARKS.every((index) => {
    const point = landmarks[index];
    return point && Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
  });
}

export function assessPose(landmarks, maxRoll = 0.14) {
  if (!validLandmarks(landmarks)) return { valid: false, reason: "missing-or-invalid-landmarks" };
  const left = landmarks[33], right = landmarks[263];
  const roll = Math.abs(Math.atan2(right.y - left.y, right.x - left.x));
  return { valid: roll <= maxRoll, roll, reason: roll <= maxRoll ? null : "head-pose" };
}

export function assessCamera({ width, height, brightness = 128, clippedFraction = 0 }) {
  const resolutionValid = width >= 640 && height >= 480;
  const lightingValid = brightness >= 40 && brightness <= 220 && clippedFraction <= 0.2;
  return { resolutionValid, lightingValid, valid: resolutionValid && lightingValid };
}

export function isUniqueFrame(currentTime, previousTime) {
  return Number.isFinite(currentTime) && currentTime > previousTime;
}

export function isNeutralExpression(currentMouthWidth, baselineMouthWidth, tolerance = 0.08) {
  return Number.isFinite(currentMouthWidth) && Number.isFinite(baselineMouthWidth) && currentMouthWidth <= baselineMouthWidth * (1 + tolerance);
}

export function median(values) {
  const valid = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!valid.length) return null;
  return valid[Math.floor(valid.length / 2)];
}

export function medianAbsoluteDeviation(values) {
  const center = median(values);
  return center === null ? null : median(values.map((value) => Math.abs(value - center)));
}

export function rejectOutliers(values, threshold = 3) {
  const center = median(values);
  const mad = medianAbsoluteDeviation(values);
  if (center === null || mad === null) return [];
  if (mad === 0) {
    const positiveDeviation = values.map((value) => Math.abs(value - center)).filter((value) => value > 0).sort((a, b) => a - b)[0];
    if (!positiveDeviation) return values.filter(Number.isFinite);
    return values.filter((value) => Number.isFinite(value) && Math.abs(value - center) <= positiveDeviation * threshold);
  }
  return values.filter((value) => Number.isFinite(value) && Math.abs(value - center) / mad <= threshold);
}

export function aggregateMeasurements(frames) {
  if (!Array.isArray(frames) || !frames.length) return null;
  const ratioKeys = [...new Set(frames.flatMap((frame) => Object.keys(frame.ratios || {})))];
  const ratios = Object.fromEntries(ratioKeys.map((key) => [
    key,
    median(rejectOutliers(frames.map((frame) => Number(frame.ratios?.[key]))))
  ]));
  const zoneKeys = [...new Set(frames.flatMap((frame) => Object.keys(frame.asymmetry?.zones || {})))];
  const zones = Object.fromEntries(zoneKeys.map((zone) => [
    zone,
    median(rejectOutliers(frames.map((frame) => Number(frame.asymmetry?.zones?.[zone]))))
  ]));
  const ratioValues = frames.map((frame) => Number(frame.ratios?.[ratioKeys[0]])).filter(Number.isFinite);
  return {
    measurementVersion: MEASUREMENT_VERSION,
    ratios,
    asymmetry: {
      zones,
      unit: "fraction-of-cheek-width",
      note: "Median raw left-right differences across captures. Percent values are fractions of cheek width, not scores."
    },
    variability: {
      ratioMad: ratioKeys.length ? medianAbsoluteDeviation(ratioValues) : null,
      note: "Median absolute deviation across captures. It describes repeatability, not accuracy."
    }
  };
}

export function classifyFaceShape({ faceLength, foreheadWidth, upperFaceWidth, cheekWidth, jawWidth }) {
  const shape = classifyFacialShapeGeometry({ faceLength, foreheadWidth, upperFaceWidth, cheekWidth, jawWidth });
  return {
    label: shape.label,
    confidence: shape.confidence,
    tendency: shape.tendency,
    widthPattern: shape.widthPattern,
    detail: shape.detail
  };
}

/*
 * Raw paired-landmark deviation. This used to return an arbitrary 0-100 score;
 * it now returns the median normalised difference so callers can decide how to
 * present it without a manufactured percentage.
 */
export function pairedDeviationFromPairs(pairs, centerline) {
  if (!Array.isArray(pairs) || !Number.isFinite(centerline)) return null;
  const errors = pairs.map(([left, right]) => Math.abs((centerline - left.x) - (right.x - centerline)) + Math.abs(left.y - right.y));
  const center = median(errors);
  return center === null ? null : { medianDeviation: center, unit: "normalized-coordinate-fraction" };
}

// Backwards-compatible name retained for older imports; the return value is a
// raw deviation object, never a score.
export const symmetryFromPairs = pairedDeviationFromPairs;

export function jawlineMeasurements(landmarks) {
  if (!validLandmarks(landmarks)) return null;
  const distance = (a, b) => Math.hypot(landmarks[a].x - landmarks[b].x, landmarks[a].y - landmarks[b].y);
  const jawWidth = distance(172, 397);
  const lowerFaceHeight = distance(1, 152);
  return { jawWidth, lowerFaceHeight, jawToLowerFaceRatio: Number((jawWidth / Math.max(lowerFaceHeight, Number.EPSILON)).toFixed(4)) };
}

export function isValidScanResult(scan) {
  return Boolean(scan && scan.validationStatus === "valid" && Number.isInteger(scan.acceptedFrameCount) && scan.acceptedFrameCount > 0 && scan.scanId && scan.timestamp && scan.algorithmVersion && scan.measurementVersion === MEASUREMENT_VERSION);
}

export function validateRoutinePayload(routine) {
  return Boolean(routine && typeof routine.programTitle === "string" && Array.isArray(routine.days) && routine.days.length > 0 && routine.days.every((day, index) => day.dayNumber === index + 1 && Array.isArray(day.exercises)));
}

export async function providerFallback(providers) {
  for (const provider of providers) {
    try {
      const result = await provider();
      if (result) return result;
    } catch {
      // Continue to the next configured provider without changing scan data.
    }
  }
  return null;
}

export function resultsDisplayState(scan) {
  return isValidScanResult(scan) ? "validated" : "unavailable";
}
