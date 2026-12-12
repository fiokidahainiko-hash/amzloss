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
    stageIndex: 0,
    stages,
    captures: {},
    lastTimestamp: -1,
    lastInstruction: "",
    blink: { phase: "awaiting-open", closedFrames: 0, peakLeft: 0, peakRight: 0, openedAt: null },
    smile: { baseline: null, samples: 0, holdFrames: 0, peakLeft: 0, peakRight: 0 },
    finalComparison: null,
    complete: false
  };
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

function summarizeStage(stage, thresholds = DEFAULT_THRESHOLDS) {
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
  const capture = summarizeStage(stage, state.thresholds);
  stage.status = "captured";
  stage.capture = capture;
  state.captures[stage.id] = capture;
  return capture;
}

/* ------------------------------------------------------------------ */
/* Frontal comparison                                                  */
/* ------------------------------------------------------------------ */

function classifyFacialShapeGeometry({ faceLength, foreheadWidth, cheekWidth, jawWidth }) {
  const values = [faceLength, foreheadWidth, cheekWidth, jawWidth];
  if (values.some((value) => !finite(value) || value <= 0)) {
    return { label: "Uncertain", confidence: "none" };
  }
  const lengthRatio = faceLength / cheekWidth;
  const margin = 0.1;
  if (Math.abs(lengthRatio - 1.5) < margin) return { label: "Oval\u2013Oblong (uncertain)", confidence: "low" };
  if (lengthRatio > 1.5) return { label: "Oblong", confidence: "low" };
  if (Math.abs(faceLength - cheekWidth) < cheekWidth * margin) {
    if (foreheadWidth > jawWidth * 1.1) return { label: "Heart", confidence: "low" };
    if (jawWidth > foreheadWidth * 1.1) return { label: "Triangle", confidence: "low" };
    return { label: "Square", confidence: "low" };
  }
  if (cheekWidth > foreheadWidth && cheekWidth > jawWidth) return { label: "Diamond", confidence: "low" };
  return { label: "Oval", confidence: "low" };
}

/*
 * Geometric ratios only. The camera aspect ratio is applied to horizontal
 * distances so mixed normalised coordinates do not distort the proportions.
 * No value here represents centimetres, attractiveness, or a medical finding.
 */
function calculateFacialMetrics(landmarks, aspect = 1) {
  if (!Array.isArray(landmarks) || landmarks.length < 455) return null;
  const point = (index) => landmarks[index];
  if (![1, 10, 33, 61, 103, 105, 152, 172, 234, 263, 291, 332, 397, 454].every((index) => point(index) && finite(point(index).x) && finite(point(index).y))) {
    return null;
  }
  const dx = (first, second) => (point(first).x - point(second).x) * aspect;
  const dy = (first, second) => point(first).y - point(second).y;
  const distance = (first, second) => Math.hypot(dx(first, second), dy(first, second));
  const cheekWidth = distance(234, 454);
  if (!(cheekWidth > 0)) return null;
  const relative = (first, second) => distance(first, second) / cheekWidth;
  const score = (error, tolerance) => Math.max(0, Math.min(100, Math.round(100 - (error / tolerance) * 100)));
  const midlineX = (point(234).x + point(454).x) / 2;

  const zoneScores = {
    eyes: score(Math.abs(dy(33, 263)) / cheekWidth, 0.1),
    nose: score((Math.abs(point(1).x - midlineX) * aspect) / cheekWidth, 0.07),
    mouth: score(Math.abs(dy(61, 291)) / cheekWidth, 0.06),
    jaw: score(Math.abs(relative(234, 172) - relative(454, 397)), 0.1),
    brows: score(Math.abs(dy(105, 334)) / cheekWidth, 0.1),
    cheeks: score(Math.abs(relative(234, 1) - relative(454, 1)), 0.1)
  };
  const symmetryScore = Math.round(Object.values(zoneScores).reduce((total, value) => total + value, 0) / Object.keys(zoneScores).length);

  const faceLength = distance(10, 152);
  const foreheadWidth = distance(103, 332);
  const jawWidth = distance(172, 397);
  const lowerFaceHeight = distance(1, 152);
  const eyeWidth = distance(33, 263);
  const mouthWidth = distance(61, 291);
  const jawToCheekRatio = jawWidth / cheekWidth;
  const jawToLowerFaceRatio = jawWidth / Math.max(lowerFaceHeight, Number.EPSILON);
  const shape = classifyFacialShapeGeometry({ faceLength, foreheadWidth, cheekWidth, jawWidth });

  return {
    symmetryScore,
    asymmetryScore: 100 - symmetryScore,
    zoneScores,
    faceShape: shape.label,
    faceShapeConfidence: shape.confidence,
    jawlineRatio: round(jawToCheekRatio, 3),
    jawToCheekRatio: round(jawToCheekRatio, 3),
    jawToLowerFaceRatio: round(jawToLowerFaceRatio, 3),
    measurements: {
      cheekWidth: round(cheekWidth),
      jawWidth: round(jawWidth),
      faceLength: round(faceLength),
      foreheadWidth: round(foreheadWidth),
      lowerFaceHeight: round(lowerFaceHeight),
      eyeWidth: round(eyeWidth),
      mouthWidth: round(mouthWidth)
    },
    metricStatus: {
      symmetry: "geometric-symmetry-index",
      jawlineRatio: "facial-ratio-not-centimetres",
      faceShape: "uncalibrated-geometric-classification"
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

  if (stage.frames.length >= definition.requiredFrames) {
    if (!isStageStable(stage.frames, thresholds)) {
      // Keep the most recent frames and ask the user to settle instead of
      // accepting jittery data. This never advances on a timer.
      stage.frames = stage.frames.slice(-Math.max(thresholds.stabilityMinFrames, 4));
      stage.acceptedFrameCount = stage.frames.length;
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
  return {
    scanSessionId: state.scanSessionId,
    algorithmVersion: state.algorithmVersion,
    captureStages,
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
  processScanFrame,
  skipCurrentStage,
  retryCurrentStage,
  finalizeScanSession
};
})();
