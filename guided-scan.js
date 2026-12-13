/* Generated from guided-scan.mjs. Edit the .mjs file and regenerate; do not edit by hand. */
/*
 * Guided multi-pose facial capture engine (pure, framework-free).
 *
 * The browser build `guided-scan.js` is generated from this file and exposes
 * `window.DebloatGuidedScan`. No camera, DOM, or storage access lives here so the
 * state machine can be unit-tested deterministically with synthetic frames.
 *
 * Coordinate conventions
 * - Landmarks and brightness checks use the raw (unmirrored) video frame.
 * - yaw is signed in degrees: positive means the subject turned toward their LEFT.
 *   This is derived from landmark geometry, not from the mirrored preview, because
 *   CSS mirroring only affects display and never the pixel data MediaPipe sees.
 * - roll is signed in degrees, positive clockwise in the image.
 * - pitch is only reported when a usable facial transformation matrix is present;
 *   otherwise it is null and pitch gating is skipped rather than guessed.
 */

(function () {
  "use strict";

const ALGORITHM_VERSION = "3.0.0";
// Measurement schema version. It changes whenever a stored measurement field
// changes meaning, so older scans are not rendered as if they used the new
// formulas.
const MEASUREMENT_VERSION = "3.1.0";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = (value) => Number.isFinite(value);

function median(values) {
  const valid = values.filter(finite).sort((a, b) => a - b);
  if (!valid.length) return null;
  const middle = Math.floor(valid.length / 2);
  return valid.length % 2 ? valid[middle] : (valid[middle - 1] + valid[middle]) / 2;
}

const mean = (values) => {
  const valid = values.filter(finite);
  return valid.length ? valid.reduce((total, value) => total + value, 0) / valid.length : null;
};

const mad = (values) => {
  const center = median(values);
  if (center === null) return null;
  return median(values.map((value) => Math.abs(value - center)));
};

const round = (value, places = 4) => {
  if (!finite(value)) return null;
  const factor = 10 ** places;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const SCAN_STAGES = [
  {
    id: "frontInitial",
    kind: "frontal",
    title: "Front",
    instruction: "Look directly at the camera. Keep your head straight and your face relaxed.",
    requiredFrames: 12
  },
  {
    id: "left",
    kind: "turn",
    direction: 1,
    title: "Left",
    instruction: "Slowly turn your head to your left. Hold that position while we capture your face.",
    requiredFrames: 8
  },
  {
    id: "right",
    kind: "turn",
    direction: -1,
    title: "Right",
    instruction: "Now slowly turn your head to your right.",
    requiredFrames: 8
  },
  {
    id: "blink",
    kind: "blink",
    title: "Blink",
    instruction: "Look forward and blink naturally once.",
    requiredFrames: 1
  },
  {
    id: "smile",
    kind: "smile",
    title: "Smile",
    instruction: "Give the camera a gentle natural smile.",
    requiredFrames: 1
  },
  {
    id: "frontFinal",
    kind: "frontFinal",
    title: "Final",
    instruction: "Return your head to the center and relax your face.",
    requiredFrames: 12
  }
];

const DEFAULT_THRESHOLDS = {
  minFaceWidth: 0.2,
  maxFaceWidth: 0.88,
  centerXTolerance: 0.16,
  centerYTolerance: 0.2,
  turnCenterXTolerance: 0.24,
  maxRollFrontal: 10,
  maxRollTurn: 16,
  maxRollExpression: 12,
  frontalYawTolerance: 8,
  turnMinYaw: 12,
  turnMaxYaw: 46,
  maxPitch: 25,
  enablePitchGate: true,
  minBrightness: 40,
  maxBrightness: 222,
  maxClippedFraction: 0.24,
  neutralSmileMax: 0.4,
  neutralJawOpenMax: 0.4,
  eyesClosedMax: 0.62,
  blinkClosedThreshold: 0.55,
  blinkOpenThreshold: 0.3,
  blinkMinClosedFrames: 2,
  smileFloor: 0.34,
  smileDelta: 0.14,
  smileAbsolute: 0.55,
  smileHoldFrames: 4,
  stabilityMinFrames: 4,
  stabilityYawMad: 3.2,
  stabilityRollMad: 2.4,
  stabilityWidthMad: 0.018,
  frontalConsistencyLandmark: 0.022,
  frontalConsistencyPose: 4.5,
  frontalConsistencyRatio: 0.06
};

/* ------------------------------------------------------------------ */
/* Geometry and pose                                                   */
/* ------------------------------------------------------------------ */

function computeFaceGeometry(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 468) return null;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const point of landmarks) {
    if (!point || !finite(point.x) || !finite(point.y)) return null;
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
  }
  const width = right - left;
  const height = bottom - top;
  if (!(width > 0) || !(height > 0)) return null;
  return {
    left,
    right,
    top,
    bottom,
    width,
    height,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2
  };
}

function poseFromLandmarks(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 468) return null;
  const eyeRight = landmarks[33];
  const eyeLeft = landmarks[263];
  const nose = landmarks[1];
  const cheekRight = landmarks[234];
  const cheekLeft = landmarks[454];
  const top = landmarks[10];
  const chin = landmarks[152];
  if (![eyeRight, eyeLeft, nose, cheekRight, cheekLeft, top, chin].every((point) => point && finite(point.x) && finite(point.y))) {
    return null;
  }
  const eyeMidX = (eyeRight.x + eyeLeft.x) / 2;
  const eyeMidY = (eyeRight.y + eyeLeft.y) / 2;
  const cheekHalf = Math.max(Math.abs(cheekLeft.x - cheekRight.x) / 2, 1e-6);
  const noseOffset = (nose.x - eyeMidX) / cheekHalf;
  // 60 is an empirical scale that maps a comfortable 15-25 degree turn onto the
  // 0.25-0.42 nose-offset region observed on ordinary webcams. It is a guidance
  // signal, not a calibrated goniometer reading.
  const yaw = clamp(noseOffset * 60, -70, 70);
  const roll = Math.atan2(eyeLeft.y - eyeRight.y, eyeLeft.x - eyeRight.x) * (180 / Math.PI);
  const faceHeight = Math.max(Math.abs(chin.y - top.y), 1e-6);
  const noseVertical = (nose.y - eyeMidY) / faceHeight;
  return {
    yaw: round(yaw, 2),
    roll: round(roll, 2),
    pitch: null,
    noseOffset: round(noseOffset, 4),
    noseVertical: round(noseVertical, 4),
    source: "landmarks"
  };
}

// MediaPipe stores the 4x4 facial transformation matrix column-major. This
// decomposition follows R = Rz * Ry * Rx and is used only as a cross-check; the
// landmark pose remains authoritative for stage decisions.
function poseFromMatrix(matrix) {
  const data = Array.isArray(matrix) ? matrix : matrix?.data;
  if (!Array.isArray(data) && !(data && typeof data.length === "number")) return null;
  if (!data || data.length < 16 || ![...data].slice(0, 12).every(finite)) return null;
  const values = [...data];
  const r00 = values[0];
  const r10 = values[1];
  const r20 = values[2];
  const r11 = values[5];
  const r21 = values[6];
  const r22 = values[10];
  const yaw = Math.atan2(-r20, Math.hypot(r00, r10)) * (180 / Math.PI);
  const pitch = Math.atan2(r21, r22) * (180 / Math.PI);
  const roll = Math.atan2(r10, r00) * (180 / Math.PI);
  return { yaw: round(yaw, 2), pitch: round(pitch, 2), roll: round(roll, 2), source: "matrix" };
}

function combinePose(landmarks, matrix) {
  const landmarkPose = poseFromLandmarks(landmarks);
  if (!landmarkPose) return null;
  const matrixPose = poseFromMatrix(matrix);
  if (!matrixPose) return { ...landmarkPose, matrixPose: null, agreement: null };
  // Matrix and landmark yaw can disagree in sign if a provider changes the
  // matrix handedness. Report the agreement instead of silently trusting it.
  const agreement = Math.abs(Math.abs(landmarkPose.yaw) - Math.abs(matrixPose.yaw));
  return {
    ...landmarkPose,
    pitch: matrixPose.pitch,
    matrixPose,
    agreement: round(agreement, 2)
  };
}

/* ------------------------------------------------------------------ */
/* Expressions                                                         */
/* ------------------------------------------------------------------ */

function blendshapeScores(blendshapes) {
  const list = Array.isArray(blendshapes?.categories)
    ? blendshapes.categories
    : Array.isArray(blendshapes?.[0]?.categories)
      ? blendshapes[0].categories
      : Array.isArray(blendshapes)
        ? blendshapes
        : [];
  const scores = {};
  for (const category of list) {
    if (category && typeof category.categoryName === "string") {
      scores[category.categoryName] = finite(category.score) ? category.score : 0;
    }
  }
  return scores;
}

function expressionScores(blendshapes) {
  const scores = blendshapeScores(blendshapes);
  const names = Object.keys(scores);
  if (!names.length) return null;
  const pick = (name) => (finite(scores[name]) ? scores[name] : null);
  const smileLeft = pick("mouthSmileLeft");
  const smileRight = pick("mouthSmileRight");
  const blinkLeft = pick("eyeBlinkLeft");
  const blinkRight = pick("eyeBlinkRight");
  const jawOpen = pick("jawOpen");
  return {
    available: true,
    smileLeft,
    smileRight,
    smileAverage: [smileLeft, smileRight].filter(finite).length
      ? mean([smileLeft, smileRight].filter(finite))
      : null,
    blinkLeft,
    blinkRight,
    blinkMax: [blinkLeft, blinkRight].filter(finite).length
      ? Math.max(...[blinkLeft, blinkRight].filter(finite))
      : null,
    jawOpen,
    names
  };
}

/* ------------------------------------------------------------------ */
/* Scan state                                                          */
/* ------------------------------------------------------------------ */

function freshStage(definition) {
  return {
    id: definition.id,
    kind: definition.kind,
    status: "pending",
    frames: [],
    acceptedFrameCount: 0,
    retries: 0,
    reason: null,
    startedAt: null,
    expressionData: null,
    capture: null
  };
}

function createScanState(options = {}) {
  const stages = {};
  for (const definition of SCAN_STAGES) stages[definition.id] = freshStage(definition);
  return {
    scanSessionId: options.scanSessionId || `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    algorithmVersion: ALGORITHM_VERSION,
    createdAt: options.now ? new Date(options.now).toISOString() : new Date().toISOString(),
    thresholds: { ...DEFAULT_THRESHOLDS, ...(options.thresholds || {}) },
    aspect: finite(options.aspect) && options.aspect > 0 ? options.aspect : 1,
    stageIndex: 0,
    stages,
    captures: {},
    lastTimestamp: -1,
    lastInstruction: "",
    blink: { phase: "awaiting-open", closedFrames: 0, peakLeft: 0, peakRight: 0, openedAt: null },
    smile: { baseline: null, samples: 0, holdFrames: 0, peakLeft: 0, peakRight: 0 },
    finalComparison: null,
    // Counts only. Reasons are quality gates, not measurement errors, and they
    // are never mixed into a score.
    frameStats: {
      accepted: 0,
      rejected: 0,
      duplicate: 0,
      unstable: 0,
      byReason: {}
    },
    complete: false
  };
}

function noteFrame(state, kind, reason) {
  if (!state.frameStats) {
    state.frameStats = { accepted: 0, rejected: 0, duplicate: 0, unstable: 0, byReason: {} };
  }
  const stats = state.frameStats;
  if (kind === "accepted") stats.accepted += 1;
  else if (kind === "duplicate") stats.duplicate += 1;
  else if (kind === "unstable") stats.unstable += 1;
  else {
    stats.rejected += 1;
    if (reason) stats.byReason[reason] = (stats.byReason[reason] || 0) + 1;
  }
}

function currentStage(state) {
  const definition = SCAN_STAGES[state.stageIndex];
  if (!definition) return null;
  return { definition, state: state.stages[definition.id] };
}

function advance(state, now) {
  // Stages that were skipped or marked unavailable still advance.
  state.stageIndex = Math.min(SCAN_STAGES.length, state.stageIndex + 1);
  const next = SCAN_STAGES[state.stageIndex];
  if (!next) {
    state.complete = true;
    return null;
  }
  const nextStage = state.stages[next.id];
  if (nextStage.status === "pending") nextStage.startedAt = now ?? Date.now();
  return next;
}

/* ------------------------------------------------------------------ */
/* Per-frame assessment                                                */
/* ------------------------------------------------------------------ */

const result = (fields) => ({
  status: "waiting",
  accepted: false,
  stageCaptured: false,
  allComplete: false,
  progress: 0,
  tone: "info",
  canSkip: false,
  ...fields
});

function assessCommon(frame, thresholds, geometry, pose, stage) {
  if (!frame || !Array.isArray(frame.landmarks) || !geometry) {
    return { reason: "no-face", instruction: "Bring your face into the oval.", tone: "warn" };
  }
  if (Number(frame.faceCount) > 1) {
    return { reason: "multiple-faces", instruction: "Only one face should be visible.", tone: "warn" };
  }
  if (geometry.width < thresholds.minFaceWidth) {
    return { reason: "too-far", instruction: "Move a little closer to the camera.", tone: "warn" };
  }
  if (geometry.width > thresholds.maxFaceWidth) {
    return { reason: "too-close", instruction: "Move slightly farther away.", tone: "warn" };
  }
  if (finite(frame.brightness) && frame.brightness < thresholds.minBrightness) {
    return { reason: "too-dark", instruction: "Your face is too dark. Please move to a brighter area.", tone: "warn" };
  }
  if ((finite(frame.brightness) && frame.brightness > thresholds.maxBrightness) ||
      (finite(frame.clippedFraction) && frame.clippedFraction > thresholds.maxClippedFraction)) {
    return { reason: "too-bright", instruction: "Too much light or glare. Avoid direct light on your face.", tone: "warn" };
  }
  const centerX = stage.kind === "turn" ? thresholds.turnCenterXTolerance : thresholds.centerXTolerance;
  if (Math.abs(geometry.centerX - 0.5) > centerX || Math.abs(geometry.centerY - 0.5) > thresholds.centerYTolerance) {
    return { reason: "off-centre", instruction: "Centre your face in the oval.", tone: "warn" };
  }
  if (!pose) {
    return { reason: "no-pose", instruction: "Hold still so tracking can settle.", tone: "warn" };
  }
  const rollLimit = stage.kind === "turn"
    ? thresholds.maxRollTurn
    : stage.kind === "blink" || stage.kind === "smile"
      ? thresholds.maxRollExpression
      : thresholds.maxRollFrontal;
  if (Math.abs(pose.roll) > rollLimit) {
    return { reason: "roll", instruction: "Keep your head upright and level.", tone: "warn" };
  }
  if (thresholds.enablePitchGate && pose.pitch !== null && pose.matrixPose && Math.abs(pose.pitch) > thresholds.maxPitch) {
    return { reason: "pitch", instruction: "Keep your head level, looking straight ahead.", tone: "warn" };
  }
  return null;
}

function assessFrontal(frame, thresholds, geometry, pose, stage) {
  const common = assessCommon(frame, thresholds, geometry, pose, stage);
  if (common) return common;
  if (Math.abs(pose.yaw) > thresholds.frontalYawTolerance) {
    return pose.yaw > 0
      ? { reason: "not-frontal", instruction: "Turn slightly to your right to face the camera.", tone: "warn" }
      : { reason: "not-frontal", instruction: "Turn slightly to your left to face the camera.", tone: "warn" };
  }
  const expression = expressionScores(frame.blendshapes);
  if (expression?.available) {
    if (finite(expression.smileAverage) && expression.smileAverage > thresholds.neutralSmileMax) {
      return { reason: "not-neutral", instruction: "Relax your expression and keep a neutral face.", tone: "warn" };
    }
    if (finite(expression.jawOpen) && expression.jawOpen > thresholds.neutralJawOpenMax) {
      return { reason: "not-neutral", instruction: "Close your mouth gently and relax your jaw.", tone: "warn" };
    }
    if (finite(expression.blinkMax) && expression.blinkMax > thresholds.eyesClosedMax) {
      return { reason: "eyes-closed", instruction: "Keep your eyes open and look at the camera.", tone: "warn" };
    }
  }
  return null;
}

function assessTurn(frame, thresholds, geometry, pose, stage) {
  const common = assessCommon(frame, thresholds, geometry, pose, stage);
  if (common) return common;
  const direction = stage.direction;
  const yaw = pose.yaw;
  if (yaw * direction < 0 && Math.abs(yaw) > thresholds.frontalYawTolerance) {
    return {
      reason: "wrong-direction",
      instruction: `Please turn toward your ${direction > 0 ? "left" : "right"}.`,
      tone: "warn"
    };
  }
  const magnitude = Math.abs(yaw);
  if (magnitude < thresholds.turnMinYaw) {
    return {
      reason: "turn-more",
      instruction: `Turn a little further to your ${direction > 0 ? "left" : "right"}.`,
      tone: "info"
    };
  }
  if (magnitude > thresholds.turnMaxYaw) {
    return { reason: "too-far", instruction: "Turn slightly back toward the camera.", tone: "info" };
  }
  return null;
}

function assessExpressionFrame(frame, thresholds, geometry, pose) {
  if (!Array.isArray(frame?.landmarks) || !geometry) {
    return { reason: "no-face", instruction: "Bring your face into the oval.", tone: "warn" };
  }
  if (Number(frame.faceCount) > 1) {
    return { reason: "multiple-faces", instruction: "Only one face should be visible.", tone: "warn" };
  }
  if (geometry.width < thresholds.minFaceWidth) {
    return { reason: "too-far", instruction: "Move a little closer to the camera.", tone: "warn" };
  }
  if (pose && Math.abs(pose.yaw) > 18) {
    return { reason: "not-frontal", instruction: "Face the camera for this step.", tone: "warn" };
  }
  if (pose && Math.abs(pose.roll) > thresholds.maxRollExpression) {
    return { reason: "roll", instruction: "Keep your head upright.", tone: "warn" };
  }
  return null;
}

function isStageStable(frames, thresholds) {
  if (frames.length < thresholds.stabilityMinFrames) return false;
  const yawMad = mad(frames.map((frame) => frame.pose?.yaw));
  const rollMad = mad(frames.map((frame) => frame.pose?.roll));
  const widthMad = mad(frames.map((frame) => frame.geometry?.width));
  return (yawMad === null || yawMad <= thresholds.stabilityYawMad) &&
    (rollMad === null || rollMad <= thresholds.stabilityRollMad) &&
    (widthMad === null || widthMad <= thresholds.stabilityWidthMad);
}

function compactFrame(frame, geometry, pose) {
  return {
    timestamp: round(frame.timestamp, 4),
    landmarks: (frame.landmarks || []).map((point) => ({ x: round(point.x, 5), y: round(point.y, 5), z: round(point.z, 5) })),
    matrix: Array.isArray(frame.matrix) ? frame.matrix.map((value) => round(value, 5)) : (frame.matrix?.data ? [...frame.matrix.data].map((value) => round(value, 5)) : null),
    pose,
    geometry: {
      width: round(geometry.width, 5),
      centerX: round(geometry.centerX, 5),
      centerY: round(geometry.centerY, 5)
    },
    brightness: round(frame.brightness, 1),
    clippedFraction: round(frame.clippedFraction, 4),
    expression: expressionScores(frame.blendshapes)
  };
}

function medianLandmarks(frames) {
  if (!frames.length) return null;
  const count = frames[0].landmarks.length;
  const output = [];
  for (let index = 0; index < count; index += 1) {
    output.push({
      x: round(median(frames.map((frame) => frame.landmarks[index]?.x)), 5),
      y: round(median(frames.map((frame) => frame.landmarks[index]?.y)), 5),
      z: round(median(frames.map((frame) => frame.landmarks[index]?.z)), 5)
    });
  }
  return output;
}

function chooseMatrix(frames, pose) {
  if (!frames.length) return null;
  const withMatrix = frames.filter((frame) => Array.isArray(frame.matrix) && frame.matrix.length >= 16);
  if (!withMatrix.length) return null;
  const target = pose?.yaw ?? 0;
  const closest = withMatrix.reduce((best, frame) =>
    Math.abs((frame.pose?.yaw ?? 0) - target) < Math.abs((best.pose?.yaw ?? 0) - target) ? frame : best
  );
  return closest.matrix;
}

function summarizeStage(stage, thresholds = DEFAULT_THRESHOLDS, aspect = 1) {
  const frames = stage.frames;
  const pose = {
    yaw: round(median(frames.map((frame) => frame.pose?.yaw)), 2),
    roll: round(median(frames.map((frame) => frame.pose?.roll)), 2),
    pitch: round(median(frames.map((frame) => frame.pose?.pitch)), 2),
    source: "landmarks+matrix"
  };
  const matrix = chooseMatrix(frames, pose);
  return {
    status: "captured",
    acceptedFrameCount: frames.length,
    aspect: round(aspect, 4),
    landmarks: medianLandmarks(frames),
    transformationMatrix: matrix,
    matrixPose: matrix ? poseFromMatrix(matrix) : null,
    pose: {
      ...pose,
      yawMad: round(mad(frames.map((frame) => frame.pose?.yaw)), 2),
      rollMad: round(mad(frames.map((frame) => frame.pose?.roll)), 2)
    },
    quality: {
      faceWidth: round(median(frames.map((frame) => frame.geometry?.width)), 4),
      centerX: round(median(frames.map((frame) => frame.geometry?.centerX)), 4),
      centerY: round(median(frames.map((frame) => frame.geometry?.centerY)), 4),
      brightness: round(median(frames.map((frame) => frame.brightness)), 1),
      clippedFraction: round(median(frames.map((frame) => frame.clippedFraction)), 4),
      stable: isStageStable(frames, thresholds)
    },
    capturedAt: new Date().toISOString()
  };
}

function finalizeStage(state, stage, stageDefinition) {
  if (stageDefinition.kind === "blink" || stageDefinition.kind === "smile") {
    const capture = {
      status: "captured",
      expressionData: { ...stage.expressionData, type: stageDefinition.kind },
      capturedAt: new Date().toISOString()
    };
    stage.status = "captured";
    stage.capture = capture;
    state.captures[stage.id] = capture;
    return capture;
  }
  if (!stage.frames.length) return null;
  const capture = summarizeStage(stage, state.thresholds, state.aspect);
  stage.status = "captured";
  stage.capture = capture;
  state.captures[stage.id] = capture;
  return capture;
}

/* ------------------------------------------------------------------ */
/* Frontal comparison                                                  */
/* ------------------------------------------------------------------ */

/*
 * Heuristic tendency classifier. There is no validated population reference
 * set behind these thresholds, so this function never claims a definitive
 * face-shape category. It reports a broad length tendency, a descriptive width
 * pattern, and an explicit inconclusive result for intermediate proportions.
 */
function classifyFacialShapeGeometry({ faceLength, foreheadWidth, upperFaceWidth, cheekWidth, jawWidth }) {
  const upperWidth = finite(upperFaceWidth) ? upperFaceWidth : foreheadWidth;
  const values = [faceLength, upperWidth, cheekWidth, jawWidth];
  if (values.some((value) => !finite(value) || value <= 0)) {
    return {
      label: "Not reliably classifiable",
      confidence: "none",
      tendency: "unavailable",
      widthPattern: "unavailable",
      detail: {
        lengthToCheekWidth: null,
        upperFaceToCheekWidth: null,
        jawToCheekWidth: null,
        widthDifference: null,
        thresholds: { longer: 1.65, shorter: 1.2, widthDifference: 0.1 },
        reasons: ["missing or invalid face geometry"],
        note: "No validated population reference data is available. Definitive face-shape categories are not claimed."
      }
    };
  }

  const lengthToCheekWidth = faceLength / cheekWidth;
  const upperFaceToCheekWidth = upperWidth / cheekWidth;
  const jawToCheekWidth = jawWidth / cheekWidth;
  const widthDifference = upperFaceToCheekWidth - jawToCheekWidth;
  const reasons = [];
  let label = "Intermediate / not reliably classifiable";
  let tendency = "intermediate";
  let confidence = "none";

  if (lengthToCheekWidth >= 1.65) {
    label = "Longer-than-wide tendency";
    tendency = "longer";
    confidence = "low";
    reasons.push("face length is at least 1.65 times cheek width");
  } else if (lengthToCheekWidth <= 1.2) {
    label = "Shorter/round tendency";
    tendency = "shorter";
    confidence = "low";
    reasons.push("face length is at most 1.2 times cheek width");
  } else {
    reasons.push("length-to-cheek-width is in an intermediate range");
  }

  let widthPattern = "upper-face and jaw width are similar";
  if (widthDifference >= 0.1) widthPattern = "upper face wider than jaw";
  else if (widthDifference <= -0.1) widthPattern = "jaw wider than upper face";
  else if (jawToCheekWidth <= 0.82) widthPattern = "jaw narrower than cheekbones";
  else if (jawToCheekWidth >= 0.95) widthPattern = "jaw nearly as wide as cheekbones";
  reasons.push(`upper-face minus jaw width is ${round(widthDifference, 3)} of cheek width`);

  return {
    label,
    confidence,
    tendency,
    widthPattern,
    detail: {
      lengthToCheekWidth: round(lengthToCheekWidth, 4),
      upperFaceToCheekWidth: round(upperFaceToCheekWidth, 4),
      jawToCheekWidth: round(jawToCheekWidth, 4),
      widthDifference: round(widthDifference, 4),
      thresholds: { longer: 1.65, shorter: 1.2, widthDifference: 0.1 },
      reasons,
      note: "Heuristic tendencies only. No validated population reference data is available, so definitive face-shape categories are not claimed."
    }
  };
}

/*
 * Raw geometric measurements only. The camera aspect ratio is applied to
 * horizontal distances so mixed normalised coordinates do not distort the
 * proportions. Values are normalised landmark ratios, never centimetres,
 * attractiveness scores, or medical findings.
 */
function calculateFacialMetrics(landmarks, aspect = 1) {
  if (!Array.isArray(landmarks) || landmarks.length < 455) return null;
  const point = (index) => landmarks[index];
  if (![1, 10, 33, 61, 103, 105, 152, 172, 234, 263, 291, 332, 397, 454].every((index) => point(index) && finite(point(index).x) && finite(point(index).y))) {
    return null;
  }
  const safeAspect = finite(aspect) && aspect > 0 ? aspect : 1;
  const dx = (first, second) => (point(first).x - point(second).x) * safeAspect;
  const dy = (first, second) => point(first).y - point(second).y;
  const distance = (first, second) => Math.hypot(dx(first, second), dy(first, second));
  const cheekWidth = distance(234, 454);
  if (!(cheekWidth > 0)) return null;
  const relative = (first, second) => distance(first, second) / cheekWidth;
  const midlineX = (point(234).x + point(454).x) / 2;

  // Raw left-right differences, expressed as a fraction of cheek width. These
  // are measurements, not scores: smaller means the paired landmarks were more
  // level or more equal in this capture.
  // Landmark 334 is validated here because it is not part of the guarded list
  // above. A missing or non-finite brow landmark makes only the brow deviation
  // unavailable; it never becomes zero and never blocks the other measurements.
  const browPoint = point(334);
  const browAvailable = Boolean(browPoint) && finite(browPoint.x) && finite(browPoint.y);
  const zoneDeviations = {
    eyes: Math.abs(dy(33, 263)) / cheekWidth,
    nose: Math.abs((point(1).x - midlineX) * safeAspect) / cheekWidth,
    mouth: Math.abs(dy(61, 291)) / cheekWidth,
    jaw: Math.abs(relative(234, 172) - relative(454, 397)),
    brows: browAvailable ? Math.abs(dy(105, 334)) / cheekWidth : null,
    cheeks: Math.abs(relative(234, 1) - relative(454, 1))
  };
  const zonePercent = Object.fromEntries(
    Object.entries(zoneDeviations).map(([zone, value]) => [zone, finite(value) ? round(value * 100, 2) : null])
  );
  const deviationValues = Object.values(zoneDeviations).filter(finite);
  const deviationMedian = median(deviationValues);
  const medianPercent = finite(deviationMedian) ? round(deviationMedian * 100, 2) : null;

  const faceLength = distance(10, 152);
  const upperFaceWidth = distance(103, 332);
  const jawWidth = distance(172, 397);
  const lowerFaceHeight = distance(1, 152);
  const eyeWidth = distance(33, 263);
  const mouthWidth = distance(61, 291);
  const noseOffsetFromMidline = Math.abs((point(1).x - midlineX) * safeAspect);

  const ratios = {
    faceLengthToCheekWidth: round(faceLength / cheekWidth, 4),
    jawToCheekWidth: round(jawWidth / cheekWidth, 4),
    upperFaceToCheekWidth: round(upperFaceWidth / cheekWidth, 4),
    jawToLowerFaceHeight: round(jawWidth / Math.max(lowerFaceHeight, Number.EPSILON), 4),
    eyeToCheekWidth: round(eyeWidth / cheekWidth, 4),
    mouthToCheekWidth: round(mouthWidth / cheekWidth, 4)
  };
  const shape = classifyFacialShapeGeometry({ faceLength, upperFaceWidth, cheekWidth, jawWidth });

  return {
    measurementVersion: MEASUREMENT_VERSION,
    measurements: {
      cheekWidth: round(cheekWidth, 4),
      jawWidth: round(jawWidth, 4),
      faceLength: round(faceLength, 4),
      upperFaceWidth: round(upperFaceWidth, 4),
      lowerFaceHeight: round(lowerFaceHeight, 4),
      eyeWidth: round(eyeWidth, 4),
      mouthWidth: round(mouthWidth, 4),
      noseOffsetFromMidline: round(noseOffsetFromMidline, 4)
    },
    ratios,
    asymmetry: {
      zones: Object.fromEntries(
        Object.entries(zoneDeviations).map(([zone, value]) => [zone, round(value, 4)])
      ),
      zonePercent,
      medianPercent,
      unit: "fraction-of-cheek-width",
      note: "Raw left-right landmark differences. Percent values are fractions of cheek width, not attractiveness or quality scores. They are not combined with capture quality, tracking stability, repeatability, or classification confidence."
    },
    faceShape: shape.label,
    faceShapeConfidence: shape.confidence,
    faceShapeTendency: shape.tendency,
    faceShapeWidthPattern: shape.widthPattern,
    faceShapeDetail: shape.detail,
    // Compatibility aliases for older callers. They are ratios, not scores.
    jawlineRatio: ratios.jawToCheekWidth,
    jawToCheekRatio: ratios.jawToCheekWidth,
    jawToLowerFaceRatio: ratios.jawToLowerFaceHeight,
    metricStatus: {
      geometry: "2d-landmark-geometry",
      units: "normalized-ratio-not-centimetres",
      asymmetry: "raw-normalized-difference-not-score",
      faceShape: "heuristic-tendency-not-validated-category"
    }
  };
}

function compareFrontalCaptures(initial, final, thresholds = DEFAULT_THRESHOLDS) {
  if (!initial?.landmarks?.length || !final?.landmarks?.length) {
    return { consistent: false, reason: "missing-capture", landmarkDeviation: null, poseDeviation: null, ratioDeviation: null };
  }
  const count = Math.min(initial.landmarks.length, final.landmarks.length);
  if (count < 455) {
    return { consistent: false, reason: "incomplete-landmarks", landmarkDeviation: null, poseDeviation: null, ratioDeviation: null };
  }
  const distances = [];
  for (let index = 0; index < count; index += 1) {
    const first = initial.landmarks[index];
    const second = final.landmarks[index];
    if (!first || !second) continue;
    distances.push(Math.hypot(first.x - second.x, first.y - second.y));
  }
  const scale = Math.max(initial.quality?.faceWidth || 0, final.quality?.faceWidth || 0, 1e-4);
  const landmarkDeviation = round((median(distances) || 0) / scale, 4);
  const poseDeviation = round(Math.max(
    Math.abs((initial.pose?.yaw ?? 0) - (final.pose?.yaw ?? 0)),
    Math.abs((initial.pose?.roll ?? 0) - (final.pose?.roll ?? 0))
  ), 2);
  const ratioOf = (capture) => {
    const landmarks = capture.landmarks;
    const distance = (a, b) => Math.hypot(landmarks[a].x - landmarks[b].x, landmarks[a].y - landmarks[b].y);
    return distance(172, 397) / Math.max(distance(234, 454), 1e-6);
  };
  const ratioDeviation = round(Math.abs(ratioOf(initial) - ratioOf(final)), 4);
  const consistent = landmarkDeviation <= thresholds.frontalConsistencyLandmark &&
    poseDeviation <= thresholds.frontalConsistencyPose &&
    ratioDeviation <= thresholds.frontalConsistencyRatio;
  return {
    consistent,
    reason: consistent ? null : "frontal-inconsistency",
    landmarkDeviation,
    poseDeviation,
    ratioDeviation
  };
}

/*
 * Repeatability is a single-session comparison of the first and last frontal
 * captures. It answers "would this same setup produce the same landmarks
 * again?" It is not a scientific accuracy claim, and it is not the average of
 * unrelated facial-zone ratings.
 */
function repeatabilityFromCaptures(initial, final, thresholds = DEFAULT_THRESHOLDS) {
  const comparison = compareFrontalCaptures(initial, final, thresholds);
  const { landmarkDeviation, poseDeviation, ratioDeviation } = comparison;
  const available = finite(landmarkDeviation) && finite(poseDeviation) && finite(ratioDeviation);
  const limits = {
    landmarkDeviation: thresholds.frontalConsistencyLandmark,
    poseDeviation: thresholds.frontalConsistencyPose,
    ratioDeviation: thresholds.frontalConsistencyRatio
  };
  if (!available) {
    return {
      available: false,
      level: "unavailable",
      label: "Not available",
      consistent: false,
      landmarkDeviation,
      poseDeviation,
      ratioDeviation,
      thresholds: limits,
      severity: null,
      reason: comparison.reason || "missing-capture",
      note: "Two usable frontal captures are required to estimate repeatability. No percentage is shown when they are missing."
    };
  }
  const severity = Math.max(
    landmarkDeviation / limits.landmarkDeviation,
    poseDeviation / limits.poseDeviation,
    ratioDeviation / limits.ratioDeviation
  );
  let level = "variable";
  let label = "Variable";
  if (severity <= 1) {
    level = "repeatable";
    label = "Repeatable";
  } else if (severity <= 1.5) {
    level = "moderate";
    label = "Moderately repeatable";
  }
  return {
    available: true,
    level,
    label,
    consistent: comparison.consistent,
    landmarkDeviation,
    poseDeviation,
    ratioDeviation,
    thresholds: limits,
    severity: round(severity, 3),
    reason: comparison.consistent ? null : "frontal-inconsistency",
    note: "Within-session agreement only: the first and last frontal captures of this same scan. It is not long-term or between-session repeatability, and it is not scientific accuracy."
  };
}

function averageMetric(captures, selector) {
  const values = captures.map(selector).filter(finite);
  if (!values.length) return null;
  return round(values.reduce((total, value) => total + value, 0) / values.length, 4);
}

/*
 * Aggregate the supported measurements once per session. Only the two frontal
 * captures contribute to frontal geometry; side, blink and smile captures are
 * never averaged into it because their coordinates are in different poses.
 */
function calculateSessionMetrics(session, aspect = 1, thresholds = DEFAULT_THRESHOLDS) {
  const initialCapture = session?.captureStages?.frontInitial || null;
  const finalCapture = session?.captureStages?.frontFinal || null;
  const initial = initialCapture?.landmarks?.length
    ? calculateFacialMetrics(initialCapture.landmarks, finite(initialCapture.aspect) ? initialCapture.aspect : aspect)
    : null;
  const final = finalCapture?.landmarks?.length
    ? calculateFacialMetrics(finalCapture.landmarks, finite(finalCapture.aspect) ? finalCapture.aspect : aspect)
    : null;
  const captures = [initial, final].filter(Boolean);
  if (!captures.length) return null;

  const measurementKeys = [
    "cheekWidth", "jawWidth", "faceLength", "upperFaceWidth",
    "lowerFaceHeight", "eyeWidth", "mouthWidth", "noseOffsetFromMidline"
  ];
  const measurements = {};
  for (const key of measurementKeys) {
    measurements[key] = averageMetric(captures, (metrics) => metrics.measurements?.[key]);
  }

  const ratioKeys = [
    "faceLengthToCheekWidth", "jawToCheekWidth", "upperFaceToCheekWidth",
    "jawToLowerFaceHeight", "eyeToCheekWidth", "mouthToCheekWidth"
  ];
  const ratios = {};
  for (const key of ratioKeys) {
    ratios[key] = averageMetric(captures, (metrics) => metrics.ratios?.[key]);
  }

  const zoneKeys = ["eyes", "nose", "mouth", "jaw", "brows", "cheeks"];
  const zoneFractions = {};
  for (const zone of zoneKeys) {
    zoneFractions[zone] = averageMetric(captures, (metrics) => metrics.asymmetry?.zones?.[zone]);
  }
  const zonePercent = Object.fromEntries(
    Object.entries(zoneFractions).map(([zone, value]) => [zone, finite(value) ? round(value * 100, 2) : null])
  );
  const presentFractions = Object.values(zoneFractions).filter(finite);
  const medianFraction = presentFractions.length ? median(presentFractions) : null;

  const classifications = captures.map((metrics) => ({
    tendency: metrics.faceShapeTendency,
    confidence: metrics.faceShapeConfidence,
    label: metrics.faceShape,
    widthPattern: metrics.faceShapeWidthPattern,
    detail: metrics.faceShapeDetail
  }));
  const tendencies = classifications.map((item) => item.tendency);
  const agreement = tendencies.length === 2 && tendencies[0] === tendencies[1] && tendencies[0] !== "unavailable";
  const agreed = agreement ? classifications[0] : null;

  const initialPose = initialCapture?.pose || null;
  const finalPose = finalCapture?.pose || null;

  return {
    measurementVersion: MEASUREMENT_VERSION,
    measurementSource: captures.length === 2 ? "initial-and-final-frontal-average" : "single-frontal-capture",
    captureCount: captures.length,
    measurements,
    ratios,
    asymmetry: {
      zones: zoneFractions,
      zonePercent,
      medianPercent: finite(medianFraction) ? round(medianFraction * 100, 2) : null,
      unit: "fraction-of-cheek-width",
      note: "Raw left-right landmark differences averaged across the frontal captures. Percent values are fractions of cheek width, not attractiveness or quality scores."
    },
    classification: {
      label: agreed ? agreed.label : "Intermediate / not reliably classifiable",
      confidence: agreed ? agreed.confidence : "none",
      tendency: agreed ? agreed.tendency : "intermediate",
      widthPattern: agreed ? agreed.widthPattern : "unavailable",
      agreement: tendencies.length === 2
        ? (agreement ? "initial and final frontal captures agree" : "initial and final frontal captures disagree")
        : "single frontal capture",
      detail: agreed ? agreed.detail : {
        reasons: [tendencies.length === 2 ? "initial and final frontal captures produced different tendencies" : "only one frontal capture was available"],
        note: "Heuristic tendencies only. No validated population reference data is available."
      }
    },
    faceShape: agreed ? agreed.label : "Intermediate / not reliably classifiable",
    faceShapeConfidence: agreed ? agreed.confidence : "none",
    faceShapeTendency: agreed ? agreed.tendency : "intermediate",
    faceShapeWidthPattern: agreed ? agreed.widthPattern : "unavailable",
    repeatability: repeatabilityFromCaptures(initialCapture, finalCapture, thresholds),
    captureQuality: {
      initialStable: initialCapture?.quality?.stable === true,
      finalStable: finalCapture?.quality?.stable === true,
      note: "Capture quality and repeatability are separate from scientific accuracy."
    },
    trackingStability: {
      initial: initialPose ? { yawMad: initialPose.yawMad ?? null, rollMad: initialPose.rollMad ?? null } : null,
      final: finalPose ? { yawMad: finalPose.yawMad ?? null, rollMad: finalPose.rollMad ?? null } : null
    },
    // Compatibility aliases for older callers. They are ratios, not scores.
    jawToCheekRatio: ratios.jawToCheekWidth,
    jawToLowerFaceRatio: ratios.jawToLowerFaceHeight,
    metricStatus: {
      geometry: "2d-landmark-geometry",
      units: "normalized-ratio-not-centimetres",
      asymmetry: "raw-normalized-difference-not-score",
      faceShape: "heuristic-tendency-not-validated-category",
      repeatability: "session-initial-vs-final-frontal"
    }
  };
}

/* ------------------------------------------------------------------ */
/* Development diagnostics                                             */
/* ------------------------------------------------------------------ */

const DIAGNOSTIC_RATIO_KEYS = [
  "faceLengthToCheekWidth", "jawToCheekWidth", "upperFaceToCheekWidth",
  "jawToLowerFaceHeight", "eyeToCheekWidth", "mouthToCheekWidth"
];

function populationStats(values) {
  const valid = values.filter(finite);
  if (!valid.length) return { count: 0, mean: null, median: null, standardDeviation: null, min: null, max: null, range: null };
  const center = valid.reduce((total, value) => total + value, 0) / valid.length;
  const variance = valid.reduce((total, value) => total + (value - center) ** 2, 0) / valid.length;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  return {
    count: valid.length,
    mean: round(center, 4),
    median: round(median(valid), 4),
    standardDeviation: round(Math.sqrt(variance), 4),
    min: round(min, 4),
    max: round(max, 4),
    range: round(max - min, 4)
  };
}

function relativeVariation(stats) {
  if (!stats || !finite(stats.standardDeviation) || !finite(stats.mean) || stats.mean === 0) return null;
  return round(stats.standardDeviation / Math.abs(stats.mean), 4);
}

function captureSummary(capture) {
  if (!capture || capture.status !== "captured") {
    return { status: capture?.status || "not-run", reason: capture?.reason || null };
  }
  const landmarks = Array.isArray(capture.landmarks) ? capture.landmarks : [];
  const complete = landmarks.filter((point) => point && finite(point.x) && finite(point.y)).length;
  return {
    status: "captured",
    acceptedFrameCount: capture.acceptedFrameCount ?? null,
    pose: capture.pose ? { yaw: capture.pose.yaw ?? null, roll: capture.pose.roll ?? null, pitch: capture.pose.pitch ?? null } : null,
    trackingStability: capture.pose ? { yawMad: capture.pose.yawMad ?? null, rollMad: capture.pose.rollMad ?? null } : null,
    imageQuality: capture.quality ? {
      faceWidth: capture.quality.faceWidth ?? null,
      brightness: capture.quality.brightness ?? null,
      clippedFraction: capture.quality.clippedFraction ?? null,
      stable: capture.quality.stable === true
    } : null,
    landmarkCompleteness: {
      present: complete,
      expected: landmarks.length || null,
      complete: landmarks.length >= 468 && complete >= 468
    }
  };
}

/*
 * A debugging report with no images, video, or raw landmark coordinates.
 * The proportions it includes are still personal measurement data and must
 * stay on the device unless the user explicitly exports them.
 */
function buildMeasurementDiagnostic(session, metrics = null, context = {}) {
  const stages = session?.captureStages || {};
  const initialMetrics = stages.frontInitial?.landmarks?.length
    ? calculateFacialMetrics(stages.frontInitial.landmarks, stages.frontInitial.aspect || context.aspect || 1)
    : null;
  const finalMetrics = stages.frontFinal?.landmarks?.length
    ? calculateFacialMetrics(stages.frontFinal.landmarks, stages.frontFinal.aspect || context.aspect || 1)
    : null;
  const proportionsOf = (item) => item ? {
    ratios: item.ratios,
    tendency: item.faceShapeTendency,
    confidence: item.faceShapeConfidence,
    label: item.faceShape,
    widthPattern: item.faceShapeWidthPattern
  } : null;
  return {
    kind: "debloat-measurement-diagnostic",
    containsImages: false,
    containsRawLandmarks: false,
    scanSessionId: session?.scanSessionId || context.scanId || null,
    algorithmVersion: session?.algorithmVersion || context.algorithmVersion || null,
    measurementVersion: session?.measurementVersion || metrics?.measurementVersion || null,
    camera: {
      width: finite(context.cameraWidth) ? context.cameraWidth : null,
      height: finite(context.cameraHeight) ? context.cameraHeight : null,
      aspect: finite(context.aspect) ? round(context.aspect, 4) : null,
      viewportWidth: finite(context.viewportWidth) ? context.viewportWidth : null,
      viewportHeight: finite(context.viewportHeight) ? context.viewportHeight : null
    },
    frames: session?.frameStats || { accepted: 0, rejected: 0, duplicate: 0, unstable: 0, byReason: {} },
    stages: {
      frontInitial: captureSummary(stages.frontInitial),
      frontFinal: captureSummary(stages.frontFinal),
      left: captureSummary(stages.left),
      right: captureSummary(stages.right),
      blink: { status: stages.blink?.status || "not-run" },
      smile: { status: stages.smile?.status || "not-run" }
    },
    withinSessionAgreement: metrics?.repeatability || null,
    proportions: {
      initial: proportionsOf(initialMetrics),
      final: proportionsOf(finalMetrics),
      session: metrics ? {
        ratios: metrics.ratios,
        tendency: metrics.faceShapeTendency,
        confidence: metrics.faceShapeConfidence,
        label: metrics.faceShape,
        widthPattern: metrics.faceShapeWidthPattern,
        agreement: metrics.classification?.agreement || null
      } : null
    },
    validationStatus: context.validationStatus || null,
    limitations: [
      "Capture quality, tracking stability, within-session frontal agreement, between-session repeatability, classification confidence, and anatomical accuracy are separate. This report does not combine them.",
      "withinSessionAgreement compares the first and last frontal captures of this one scan. It is not long-term repeatability.",
      "Face-shape fields are heuristic tendencies. They are not a validated face-shape category.",
      "No image, video, or raw landmark coordinates are included."
    ]
  };
}

/*
 * Compare independent completed scans of the same setup. This is deliberately
 * separate from repeatabilityFromCaptures(), which only compares the first and
 * last frontal capture inside one scan. Agreement of the tendency label is
 * recorded, but it is not treated as evidence of anatomical accuracy.
 */
function compareScanSessions(scans) {
  const list = Array.isArray(scans) ? scans.filter(Boolean) : [];
  const usable = list.filter((scan) => scan.validationStatus === "valid" && scan.ratios);
  const rejected = list
    .filter((scan) => scan.validationStatus !== "valid" || !scan.ratios)
    .map((scan) => ({
      scanSessionId: scan.scanId || scan.scanSessionId || null,
      validationStatus: scan.validationStatus || "unknown",
      reason: scan.validation?.missingStages?.length
        ? `missing stages: ${scan.validation.missingStages.join(", ")}`
        : (scan.validationStatus === "incomplete" ? "no validated neutral frontal capture" : "measurements unavailable")
    }));
  const measurements = {};
  for (const key of DIAGNOSTIC_RATIO_KEYS) {
    const stats = populationStats(usable.map((scan) => scan.ratios?.[key]));
    measurements[key] = { ...stats, relativeVariation: relativeVariation(stats) };
  }
  const tendencies = usable.map((scan) => scan.faceShapeTendency || scan.classification?.tendency || "unavailable");
  const counts = {};
  for (const tendency of tendencies) counts[tendency] = (counts[tendency] || 0) + 1;
  const distinct = Object.keys(counts);
  return {
    kind: "debloat-between-session-comparison",
    scanCount: list.length,
    comparedCount: usable.length,
    rejected,
    measurements,
    classification: {
      tendencies,
      counts,
      unanimous: distinct.length === 1 && tendencies.length > 0,
      note: "Matching tendency labels across scans does not prove the measurements are anatomically accurate. A disagreement means the heuristic was not stable for this set."
    },
    distinction: "This compares independent scan sessions. It is not the within-session first-to-final frontal comparison shown as frontal repeatability."
  };
}

/* ------------------------------------------------------------------ */
/* Main frame processor                                                */
/* ------------------------------------------------------------------ */

function processScanFrame(state, rawFrame) {
  if (!state || state.complete) {
    return result({ status: "complete", allComplete: true, instruction: "Capture complete." });
  }
  const stageInfo = currentStage(state);
  if (!stageInfo) {
    state.complete = true;
    return result({ status: "complete", allComplete: true, instruction: "Capture complete." });
  }
  const { definition, state: stage } = stageInfo;
  const thresholds = state.thresholds;
  const now = finite(rawFrame?.now) ? rawFrame.now : Date.now();

  if (stage.status === "skipped" || stage.status === "unavailable" || stage.status === "captured") {
    advance(state, now);
    return processScanFrame(state, rawFrame);
  }

  // Expression stages progress on blendshape transitions and do not require a
  // unique decoded video frame.
  if (definition.kind === "blink" || definition.kind === "smile") {
    return processExpressionFrame(state, definition, stage, rawFrame, thresholds, now);
  }

  const timestamp = Number(rawFrame?.timestamp);
  if (!finite(timestamp) || timestamp <= state.lastTimestamp + 0.0005) {
    noteFrame(state, "duplicate");
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      status: "duplicate",
      instruction: state.lastInstruction || definition.instruction,
      progress: stage.acceptedFrameCount / definition.requiredFrames,
      tone: "info"
    });
  }
  state.lastTimestamp = timestamp;

  const geometry = computeFaceGeometry(rawFrame.landmarks);
  const pose = combinePose(rawFrame.landmarks, rawFrame.matrix);

  const failure = definition.kind === "turn"
    ? assessTurn(rawFrame, thresholds, geometry, pose, definition)
    : assessFrontal(rawFrame, thresholds, geometry, pose, definition);

  const progress = Math.min(1, stage.acceptedFrameCount / definition.requiredFrames);

  if (failure) {
    // A rejected frame does not silently reset accepted data, but keeping a long
    // stale buffer across a large head movement would mix poses. Drop the buffer
    // when the face leaves or the pose changes drastically.
    const dropBuffer = ["no-face", "multiple-faces", "too-far", "too-close", "wrong-direction", "not-frontal"].includes(failure.reason);
    if (dropBuffer && stage.frames.length) {
      stage.frames = [];
      stage.acceptedFrameCount = 0;
      stage.reason = failure.reason;
    }
    noteFrame(state, "rejected", failure.reason);
    state.lastInstruction = failure.instruction;
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      instruction: failure.instruction,
      reason: failure.reason,
      tone: failure.tone,
      progress: stage.frames.length / definition.requiredFrames
    });
  }

  stage.frames.push(compactFrame(rawFrame, geometry, pose));
  stage.acceptedFrameCount = stage.frames.length;
  noteFrame(state, "accepted");

  if (stage.frames.length >= definition.requiredFrames) {
    if (!isStageStable(stage.frames, thresholds)) {
      // Keep the most recent frames and ask the user to settle instead of
      // accepting jittery data. This never advances on a timer.
      stage.frames = stage.frames.slice(-Math.max(thresholds.stabilityMinFrames, 4));
      stage.acceptedFrameCount = stage.frames.length;
      noteFrame(state, "unstable");
      state.lastInstruction = "Hold still for a moment while tracking settles.";
      return result({
        stageId: definition.id,
        stageIndex: state.stageIndex,
        status: "collecting",
        instruction: state.lastInstruction,
        reason: "unstable",
        tone: "info",
        progress: stage.frames.length / definition.requiredFrames
      });
    }
    const capture = finalizeStage(state, stage, definition);

    if (definition.kind === "frontFinal") {
      const initial = state.captures.frontInitial;
      const comparison = compareFrontalCaptures(initial, capture, thresholds);
      state.finalComparison = comparison;
      if (!comparison.consistent && stage.retries < 1) {
        stage.retries += 1;
        stage.status = "pending";
        stage.frames = [];
        stage.acceptedFrameCount = 0;
        stage.capture = null;
        delete state.captures.frontFinal;
        state.lastInstruction = "Let's repeat the final front capture so the two samples match.";
        return result({
          stageId: definition.id,
          stageIndex: state.stageIndex,
          status: "retrying",
          instruction: state.lastInstruction,
          reason: "frontal-inconsistency",
          tone: "warn",
          progress: 0
        });
      }
    }

    const next = advance(state, now);
    state.lastInstruction = next ? next.instruction : "Capture complete.";
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      status: "captured",
      stageCaptured: true,
      allComplete: state.complete,
      instruction: state.lastInstruction,
      tone: "ok",
      progress: 1
    });
  }

  state.lastInstruction = definition.instruction;
  return result({
    stageId: definition.id,
    stageIndex: state.stageIndex,
    status: "collecting",
    accepted: true,
    instruction: definition.instruction,
    tone: "ok",
    progress
  });
}

function finishExpressionStage(state, definition, stage, expressionData, now) {
  stage.expressionData = expressionData;
  finalizeStage(state, stage, definition);
  const next = advance(state, now);
  state.lastInstruction = next ? next.instruction : "Capture complete.";
  return result({
    stageId: definition.id,
    stageIndex: state.stageIndex,
    status: "captured",
    stageCaptured: true,
    allComplete: state.complete,
    instruction: state.lastInstruction,
    tone: "ok",
    progress: 1
  });
}

function processExpressionFrame(state, definition, stage, frame, thresholds, now) {
  if (!Array.isArray(frame?.landmarks) || !computeFaceGeometry(frame.landmarks)) {
    noteFrame(state, "rejected", "no-face");
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      instruction: "Bring your face into the oval.",
      reason: "no-face",
      tone: "warn",
      canSkip: true
    });
  }
  const geometry = computeFaceGeometry(frame.landmarks);
  const pose = combinePose(frame.landmarks, frame.matrix);
  const failure = assessExpressionFrame(frame, thresholds, geometry, pose);
  if (failure) {
    noteFrame(state, "rejected", failure.reason);
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      instruction: failure.instruction,
      reason: failure.reason,
      tone: failure.tone,
      canSkip: true
    });
  }
  const scores = expressionScores(frame.blendshapes);
  if (!scores?.available || (definition.kind === "blink" && !finite(scores.blinkMax)) || (definition.kind === "smile" && !finite(scores.smileAverage))) {
    stage.status = "unavailable";
    stage.reason = "blendshapes-unavailable";
    const next = advance(state, now);
    state.lastInstruction = next ? next.instruction : "Capture complete.";
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      status: "unavailable",
      stageCaptured: false,
      allComplete: state.complete,
      instruction: `${definition.title} check is unavailable on this device, so it was recorded as not measured.`,
      tone: "warn",
      canSkip: true
    });
  }

  if (definition.kind === "blink") {
    const tracker = state.blink;
    const closed = scores.blinkMax >= thresholds.blinkClosedThreshold;
    const open = scores.blinkMax <= thresholds.blinkOpenThreshold;
    tracker.peakLeft = Math.max(tracker.peakLeft, scores.blinkLeft || 0);
    tracker.peakRight = Math.max(tracker.peakRight, scores.blinkRight || 0);
    if (tracker.phase === "awaiting-open" || tracker.phase === "open") {
      if (open) {
        tracker.phase = "open";
        tracker.openedAt = tracker.openedAt ?? now;
        return result({
          stageId: definition.id,
          stageIndex: state.stageIndex,
          status: "collecting",
          instruction: "Blink naturally once, then open your eyes.",
          tone: "ok",
          progress: 0.33
        });
      }
      if (closed && tracker.phase === "open") {
        tracker.phase = "closing";
        tracker.closedFrames = 1;
        return result({
          stageId: definition.id,
          stageIndex: state.stageIndex,
          status: "collecting",
          instruction: "Good — now open your eyes.",
          tone: "ok",
          progress: 0.66
        });
      }
      return result({
        stageId: definition.id,
        stageIndex: state.stageIndex,
        status: "collecting",
        instruction: "Look at the camera with your eyes open, then blink once.",
        tone: "info",
        progress: 0
      });
    }
    if (tracker.phase === "closing") {
      if (closed) {
        tracker.closedFrames += 1;
        return result({
          stageId: definition.id,
          stageIndex: state.stageIndex,
          status: "collecting",
          instruction: "Now open your eyes to complete the blink.",
          tone: "ok",
          progress: 0.75
        });
      }
      if (open && tracker.closedFrames >= thresholds.blinkMinClosedFrames) {
        const bothEyes = tracker.peakLeft >= thresholds.blinkClosedThreshold * 0.9 &&
          tracker.peakRight >= thresholds.blinkClosedThreshold * 0.9;
        if (!bothEyes) {
          tracker.phase = "open";
          tracker.closedFrames = 0;
          tracker.peakLeft = 0;
          tracker.peakRight = 0;
          return result({
            stageId: definition.id,
            stageIndex: state.stageIndex,
            status: "collecting",
            instruction: "Try blinking both eyes together, then open them.",
            tone: "info",
            progress: 0.5
          });
        }
        const expressionData = {
          technique: "blendshape-transition",
          closedFrames: tracker.closedFrames,
          peakBlinkLeft: round(tracker.peakLeft, 3),
          peakBlinkRight: round(tracker.peakRight, 3),
          durationMs: tracker.openedAt ? Math.max(0, Math.round(now - tracker.openedAt)) : null,
          reopened: true
        };
        return finishExpressionStage(state, definition, stage, expressionData, now);
      }
      if (open) {
        tracker.phase = "open";
        tracker.closedFrames = 0;
        return result({
          stageId: definition.id,
          stageIndex: state.stageIndex,
          status: "collecting",
          instruction: "Almost — blink a little longer and then open your eyes.",
          tone: "info",
          progress: 0.5
        });
      }
    }
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      status: "collecting",
      instruction: "Blink naturally once.",
      tone: "info",
      progress: 0.25
    });
  }

  // Smile
  const tracker = state.smile;
  const smile = scores.smileAverage;
  tracker.samples += 1;
  tracker.peakLeft = Math.max(tracker.peakLeft, scores.smileLeft || 0);
  tracker.peakRight = Math.max(tracker.peakRight, scores.smileRight || 0);
  tracker.baseline = tracker.baseline === null ? smile : Math.min(tracker.baseline, smile);
  const bothSides = (scores.smileLeft ?? 0) >= thresholds.smileFloor * 0.6 &&
    (scores.smileRight ?? 0) >= thresholds.smileFloor * 0.6;
  const clearlySmiling = bothSides && ((smile >= thresholds.smileFloor && smile - tracker.baseline >= thresholds.smileDelta) ||
    smile >= thresholds.smileAbsolute);
  if (clearlySmiling) {
    tracker.holdFrames += 1;
    if (tracker.holdFrames >= thresholds.smileHoldFrames) {
      const expressionData = {
        technique: "blendshape-transition",
        baselineSmile: round(tracker.baseline, 3),
        peakSmileLeft: round(tracker.peakLeft, 3),
        peakSmileRight: round(tracker.peakRight, 3),
        holdFrames: tracker.holdFrames
      };
      return finishExpressionStage(state, definition, stage, expressionData, now);
    }
    return result({
      stageId: definition.id,
      stageIndex: state.stageIndex,
      status: "collecting",
      instruction: "Hold that smile for a moment.",
      tone: "ok",
      progress: Math.min(0.9, tracker.holdFrames / thresholds.smileHoldFrames)
    });
  }
  tracker.holdFrames = 0;
  return result({
    stageId: definition.id,
    stageIndex: state.stageIndex,
    status: "collecting",
    instruction: "Give the camera a gentle natural smile.",
    tone: "info",
    progress: 0.25
  });
}

/* ------------------------------------------------------------------ */
/* Skip / retry / session summary                                      */
/* ------------------------------------------------------------------ */

function skipCurrentStage(state, reason = "user-skipped") {
  const stageInfo = currentStage(state);
  if (!stageInfo) return state;
  const { state: stage } = stageInfo;
  stage.status = "skipped";
  stage.reason = reason;
  stage.frames = [];
  stage.acceptedFrameCount = 0;
  stage.capture = { status: "skipped", reason, skippedAt: new Date().toISOString() };
  state.captures[stage.id] = stage.capture;
  advance(state);
  state.lastInstruction = SCAN_STAGES[state.stageIndex]?.instruction || "Capture complete.";
  return state;
}

function retryCurrentStage(state, reason = "user-retry") {
  const stageInfo = currentStage(state);
  if (!stageInfo) return state;
  const { state: stage } = stageInfo;
  stage.status = "pending";
  stage.frames = [];
  stage.acceptedFrameCount = 0;
  stage.capture = null;
  stage.reason = reason;
  delete state.captures[stage.id];
  if (stage.id === "blink") state.blink = { phase: "awaiting-open", closedFrames: 0, peakLeft: 0, peakRight: 0, openedAt: null };
  if (stage.id === "smile") state.smile = { baseline: null, samples: 0, holdFrames: 0, peakLeft: 0, peakRight: 0 };
  state.lastTimestamp = -1;
  return state;
}

function finalizeScanSession(state) {
  const captureStages = {};
  const missingStages = [];
  const skippedStages = [];
  const unavailableStages = [];
  for (const definition of SCAN_STAGES) {
    const stage = state.stages[definition.id];
    const capture = state.captures[definition.id] || null;
    captureStages[definition.id] = capture;
    if (stage.status === "skipped") skippedStages.push(definition.id);
    else if (stage.status === "unavailable") unavailableStages.push(definition.id);
    else if (stage.status !== "captured" || !capture) missingStages.push(definition.id);
  }
  const neutralStages = ["frontInitial", "frontFinal"];
  const neutralCaptured = neutralStages.every((id) => captureStages[id]?.status === "captured" && captureStages[id].landmarks?.length);
  const captureComplete = missingStages.length === 0;
  const stability = state.finalComparison || {
    consistent: null,
    reason: "comparison-not-run",
    landmarkDeviation: null,
    poseDeviation: null,
    ratioDeviation: null
  };
  const sideObservation = (capture) => {
    if (!capture?.landmarks?.length) {
      return {
        status: capture?.status || "not-run",
        usableForFrontalGeometry: false,
        note: "Side captures are used only for pose validation and are never averaged into frontal geometry."
      };
    }
    const geometry = computeFaceGeometry(capture.landmarks);
    return {
      status: "captured",
      pose: capture.pose ? { yaw: capture.pose.yaw, roll: capture.pose.roll, pitch: capture.pose.pitch } : null,
      faceWidth: round(capture.quality?.faceWidth ?? geometry.width, 4),
      stable: capture.quality?.stable === true,
      usableForFrontalGeometry: false,
      note: "Side captures are used only for pose validation and are never averaged into frontal geometry."
    };
  };
  return {
    scanSessionId: state.scanSessionId,
    algorithmVersion: state.algorithmVersion,
    measurementVersion: MEASUREMENT_VERSION,
    frameStats: state.frameStats || { accepted: 0, rejected: 0, duplicate: 0, unstable: 0, byReason: {} },
    captureStages,
    sideObservations: {
      left: sideObservation(captureStages.left),
      right: sideObservation(captureStages.right)
    },
    validation: {
      captureComplete,
      qualityChecksPassed: neutralCaptured && stability.consistent !== false,
      neutralFrontalCaptured: neutralCaptured,
      missingStages,
      skippedStages,
      unavailableStages,
      measurementStability: stability,
      expressionChecks: {
        blink: captureStages.blink?.status === "captured" ? "completed" : (captureStages.blink?.status || "not-run"),
        smile: captureStages.smile?.status === "captured" ? "completed" : (captureStages.smile?.status || "not-run"),
        note: "Blink and smile confirm interaction only. They are not secure biometric liveness or identity verification."
      }
    }
  };
}


window.DebloatGuidedScan = {
  ALGORITHM_VERSION,
  MEASUREMENT_VERSION,
  median,
  SCAN_STAGES,
  DEFAULT_THRESHOLDS,
  computeFaceGeometry,
  poseFromLandmarks,
  poseFromMatrix,
  combinePose,
  blendshapeScores,
  expressionScores,
  createScanState,
  currentStage,
  classifyFacialShapeGeometry,
  calculateFacialMetrics,
  compareFrontalCaptures,
  repeatabilityFromCaptures,
  calculateSessionMetrics,
  processScanFrame,
  skipCurrentStage,
  retryCurrentStage,
  finalizeScanSession,
  buildMeasurementDiagnostic,
  compareScanSessions
};
})();
