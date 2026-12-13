import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ALGORITHM_VERSION,
  DEFAULT_THRESHOLDS,
  MEASUREMENT_VERSION,
  SCAN_STAGES,
  buildMeasurementDiagnostic,
  calculateFacialMetrics,
  calculateSessionMetrics,
  classifyFacialShapeGeometry,
  compareFrontalCaptures,
  compareScanSessions,
  computeFaceGeometry,
  createScanState,
  expressionScores,
  finalizeScanSession,
  poseFromLandmarks,
  poseFromMatrix,
  processScanFrame,
  repeatabilityFromCaptures,
  retryCurrentStage,
  skipCurrentStage
} from "./guided-scan.mjs";

/*
 * Synthetic face fixture. It mirrors the landmark indices used by MediaPipe:
 * 1 nose, 10 forehead, 33/263 outer eye corners, 152 chin, 172/397 jaw,
 * 234/454 cheek edges. yaw is encoded so that poseFromLandmarks reads back the
 * requested value under the documented +yaw = subject's left convention.
 */
function face({ yaw = 0, roll = 0, width = 0.4, cx = 0.5, cy = 0.5 } = {}) {
  const points = Array.from({ length: 478 }, () => ({ x: cx, y: cy, z: 0 }));
  const half = width / 2;
  points[10] = { x: cx, y: cy - 0.44, z: 0 };
  points[152] = { x: cx, y: cy + 0.44, z: 0 };
  points[234] = { x: cx - half, y: cy, z: 0 };
  points[454] = { x: cx + half, y: cy, z: 0 };
  points[33] = { x: cx - 0.3 * half, y: cy - 0.16, z: 0 };
  points[263] = { x: cx + 0.3 * half, y: cy - 0.16, z: 0 };
  points[1] = { x: cx + (yaw / 60) * half, y: cy + 0.16, z: 0 };
  points[172] = { x: cx - 0.8 * half, y: cy + 0.5, z: 0 };
  points[397] = { x: cx + 0.8 * half, y: cy + 0.5, z: 0 };
  points[61] = { x: cx - 0.3 * half, y: cy + 0.36, z: 0 };
  points[291] = { x: cx + 0.3 * half, y: cy + 0.36, z: 0 };
  points[105] = { x: cx - 0.47 * half, y: cy - 0.23, z: 0 };
  points[332] = { x: cx + 0.47 * half, y: cy - 0.23, z: 0 };
  if (roll) {
    const radians = (roll * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    for (const point of points) {
      const dx = point.x - cx;
      const dy = point.y - cy;
      point.x = cx + dx * cos - dy * sin;
      point.y = cy + dx * sin + dy * cos;
    }
  }
  return points;
}

const blendshapes = (overrides = {}) => [{
  categories: Object.entries({
    eyeBlinkLeft: 0,
    eyeBlinkRight: 0,
    mouthSmileLeft: 0,
    mouthSmileRight: 0,
    jawOpen: 0,
    ...overrides
  }).map(([categoryName, score]) => ({ categoryName, score }))
}];

function rig() {
  const state = createScanState({ now: 0, scanSessionId: "test-session" });
  let time = 0;
  const feed = (landmarks, options = {}) => {
    time += 0.033;
    return processScanFrame(state, {
      landmarks,
      faceCount: options.faceCount ?? 1,
      brightness: options.brightness ?? 120,
      clippedFraction: options.clippedFraction ?? 0,
      timestamp: options.timestamp ?? time,
      now: time * 1000,
      blendshapes: options.blendshapes ?? blendshapes(),
      matrix: options.matrix ?? null
    });
  };
  const feedUntilCaptured = (landmarks, options = {}, limit = 40) => {
    let last = null;
    for (let index = 0; index < limit; index += 1) {
      last = feed(landmarks, options);
      if (last.stageCaptured) return last;
    }
    return last;
  };
  const completeFront = (yaw = 0) => feedUntilCaptured(face({ yaw }));
  const completeTurns = () => {
    completeFront(0);
    feedUntilCaptured(face({ yaw: 18 }));
    feedUntilCaptured(face({ yaw: -18 }));
  };
  const completeBlink = () => {
    for (let index = 0; index < 3; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 }) });
    for (let index = 0; index < 3; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.82, eyeBlinkRight: 0.78 }) });
    return feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.08, eyeBlinkRight: 0.06 }) });
  };
  const completeSmile = () => {
    feed(face(), { blendshapes: blendshapes({ mouthSmileLeft: 0.08, mouthSmileRight: 0.08 }) });
    let last = null;
    for (let index = 0; index < 6; index += 1) {
      last = feed(face(), { blendshapes: blendshapes({ mouthSmileLeft: 0.72, mouthSmileRight: 0.68 }) });
    }
    return last;
  };
  return { state, feed, feedUntilCaptured, completeFront, completeTurns, completeBlink, completeSmile };
}

test("algorithm version and stage order match the guided capture contract", () => {
  assert.equal(ALGORITHM_VERSION, "3.0.0");
  assert.deepEqual(SCAN_STAGES.map((stage) => stage.id), ["frontInitial", "left", "right", "blink", "smile", "frontFinal"]);
  assert.deepEqual(SCAN_STAGES.map((stage) => stage.instruction), [
    "Look directly at the camera. Keep your head straight and your face relaxed.",
    "Slowly turn your head to your left. Hold that position while we capture your face.",
    "Now slowly turn your head to your right.",
    "Look forward and blink naturally once.",
    "Give the camera a gentle natural smile.",
    "Return your head to the center and relax your face."
  ]);
});

test("computes face geometry from normalized landmarks", () => {
  const geometry = computeFaceGeometry(face({ width: 0.4, cx: 0.5, cy: 0.5 }));
  assert.ok(Math.abs(geometry.width - 0.4) < 1e-9);
  assert.ok(Math.abs(geometry.centerX - 0.5) < 1e-9);
  assert.equal(computeFaceGeometry([]), null);
});

test("signed yaw treats a subject-left turn as positive", () => {
  assert.ok(poseFromLandmarks(face({ yaw: 18 })).yaw > 0);
  assert.ok(poseFromLandmarks(face({ yaw: -18 })).yaw < 0);
  assert.ok(Math.abs(poseFromLandmarks(face({ yaw: 0 })).yaw) < 0.001);
});

test("decomposes identity and yaw rotations from the transformation matrix", () => {
  const identity = new Array(16).fill(0);
  identity[0] = identity[5] = identity[10] = identity[15] = 1;
  const rest = poseFromMatrix(identity);
  assert.deepEqual([rest.yaw, rest.pitch, rest.roll], [0, 0, 0]);

  const theta = (20 * Math.PI) / 180;
  const yawMatrix = new Array(16).fill(0);
  yawMatrix[0] = Math.cos(theta);
  yawMatrix[2] = -Math.sin(theta);
  yawMatrix[5] = 1;
  yawMatrix[8] = Math.sin(theta);
  yawMatrix[10] = Math.cos(theta);
  yawMatrix[15] = 1;
  assert.ok(Math.abs(poseFromMatrix(yawMatrix).yaw - 20) < 0.01);
  assert.equal(poseFromMatrix(null), null);
});

test("frontal stage captures only unique, stable, valid frames", () => {
  const { state, feed } = rig();
  const first = feed(face());
  assert.equal(first.status, "collecting");
  assert.equal(first.accepted, true);

  const duplicate = feed(face(), { timestamp: 0.033 });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(state.stages.frontInitial.acceptedFrameCount, 1);
  assert.equal(state.stageIndex, 0);
});

test("frontal stage does not advance because of elapsed time", () => {
  const { state, feed } = rig();
  for (let index = 0; index < 5; index += 1) feed(face());
  assert.equal(state.stageIndex, 0);
  assert.equal(state.stages.frontInitial.status, "pending");
  assert.ok(state.stages.frontInitial.acceptedFrameCount < 12);
});

test("frontal rejects multiple faces and off-centre positioning with guidance", () => {
  const { state, feed } = rig();
  const multiple = feed(face(), { faceCount: 2 });
  assert.equal(multiple.reason, "multiple-faces");
  assert.match(multiple.instruction, /one face/i);
  const offCentre = feed(face({ cx: 0.78 }));
  assert.equal(offCentre.reason, "off-centre");
  assert.match(offCentre.instruction, /Centre/i);
  assert.equal(state.stageIndex, 0);
});

test("full frontal capture stores landmarks, pose, quality and matrix", () => {
  const { state, completeFront } = rig();
  const identity = new Array(16).fill(0);
  identity[0] = identity[5] = identity[10] = identity[15] = 1;
  let result = null;
  for (let index = 0; index < 20; index += 1) {
    result = processScanFrame(state, {
      landmarks: face(),
      faceCount: 1,
      brightness: 118,
      clippedFraction: 0.01,
      timestamp: index * 0.05,
      now: index * 50,
      blendshapes: blendshapes(),
      matrix: identity
    });
    if (result.stageCaptured) break;
  }
  assert.equal(result.status, "captured");
  const capture = state.captures.frontInitial;
  assert.equal(capture.status, "captured");
  assert.equal(capture.landmarks.length, 478);
  assert.equal(capture.transformationMatrix.length, 16);
  assert.ok(Number.isFinite(capture.pose.yaw));
  assert.ok(Number.isFinite(capture.quality.faceWidth));
  assert.ok(capture.acceptedFrameCount >= 12);
});

test("left turn requires a real leftward pose and warns on the wrong direction", () => {
  const { state, feed, completeFront } = rig();
  completeFront(0);
  const wrong = feed(face({ yaw: -18 }));
  assert.equal(wrong.reason, "wrong-direction");
  assert.match(wrong.instruction, /left/i);
  const insufficient = feed(face({ yaw: 4 }));
  assert.equal(insufficient.reason, "turn-more");
  assert.match(insufficient.instruction, /further to your left/i);
  assert.equal(state.stageIndex, 1);
});

test("right turn requires the opposite rotation", () => {
  const { state, feed, completeFront } = rig();
  completeFront(0);
  feed(face({ yaw: 18 }));
  // Advance left stage to a captured state.
  let result = null;
  for (let index = 0; index < 20; index += 1) {
    result = feed(face({ yaw: 18 }));
    if (result.stageCaptured) break;
  }
  assert.equal(state.stageIndex, 2);
  const wrong = feed(face({ yaw: 18 }));
  assert.equal(wrong.reason, "wrong-direction");
  assert.match(wrong.instruction, /right/i);
});

test("side captures store genuinely opposite yaw values", () => {
  const { state, completeTurns } = rig();
  completeTurns();
  const left = state.captures.left;
  const right = state.captures.right;
  assert.ok(left.pose.yaw > 0);
  assert.ok(right.pose.yaw < 0);
  assert.ok(left.landmarks.length === 478 && right.landmarks.length === 478);
});

test("blink requires an open -> closed -> reopen transition", () => {
  const { state, feed, completeTurns } = rig();
  completeTurns();
  for (let index = 0; index < 3; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.04, eyeBlinkRight: 0.04 }) });
  const single = feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.88 }) });
  assert.equal(single.stageCaptured, false);
  feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.04, eyeBlinkRight: 0.04 }) });
  assert.equal(state.captures.blink, undefined, "one closed frame must not count as a blink");
  assert.equal(state.stageIndex, 3);

  // Retry the sequence with a longer closure.
  for (let index = 0; index < 2; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 }) });
  for (let index = 0; index < 3; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.86, eyeBlinkRight: 0.8 }) });
  const done = feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.07, eyeBlinkRight: 0.05 }) });
  assert.equal(done.status, "captured");
  assert.equal(state.captures.blink.expressionData.reopened, true);
  assert.equal(state.captures.blink.expressionData.closedFrames, 3);
  assert.equal(state.captures.blink.landmarks, undefined, "expression capture must not store neutral landmarks");
});

test("a one-eyed wink is not accepted as a blink", () => {
  const { state, feed, completeTurns } = rig();
  completeTurns();
  for (let index = 0; index < 3; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.04, eyeBlinkRight: 0.04 }) });
  for (let index = 0; index < 3; index += 1) feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.03 }) });
  const reopened = feed(face(), { blendshapes: blendshapes({ eyeBlinkLeft: 0.04, eyeBlinkRight: 0.04 }) });
  assert.equal(reopened.stageCaptured, false);
  assert.equal(state.captures.blink, undefined);
  assert.equal(state.stageIndex, 3);
});

test("smile requires a sustained expression change", () => {
  const { state, feed, completeTurns, completeBlink } = rig();
  completeTurns();
  completeBlink();
  assert.equal(state.stageIndex, 4);
  feed(face(), { blendshapes: blendshapes({ mouthSmileLeft: 0.08, mouthSmileRight: 0.08 }) });
  const single = feed(face(), { blendshapes: blendshapes({ mouthSmileLeft: 0.7, mouthSmileRight: 0.7 }) });
  assert.equal(single.stageCaptured, false, "one smile frame is not enough");
  let done = null;
  for (let index = 0; index < 6; index += 1) {
    done = feed(face(), { blendshapes: blendshapes({ mouthSmileLeft: 0.7, mouthSmileRight: 0.7 }) });
    if (done.stageCaptured) break;
  }
  assert.equal(done.status, "captured");
  assert.equal(state.captures.smile.expressionData.holdFrames >= 4, true);
  assert.equal(state.captures.smile.landmarks, undefined);
});

test("expression stages become unavailable when blendshapes are missing", () => {
  const { state, feed, completeTurns } = rig();
  completeTurns();
  const result = feed(face(), { blendshapes: [] });
  assert.equal(result.status, "unavailable");
  assert.equal(result.stageCaptured, false);
  assert.equal(state.stages.blink.status, "unavailable");
  assert.equal(state.stageIndex, 4);
});

test("skipping a stage advances and records it as skipped", () => {
  const { state, completeTurns } = rig();
  completeTurns();
  skipCurrentStage(state, "cannot-blink");
  assert.equal(state.stages.blink.status, "skipped");
  assert.equal(state.captures.blink.status, "skipped");
  assert.equal(state.stageIndex, 4);
  const session = finalizeScanSession(state);
  assert.deepEqual(session.validation.skippedStages, ["blink"]);
});

test("retrying a stage clears its buffer without resetting earlier captures", () => {
  const { state, feed } = rig();
  for (let index = 0; index < 5; index += 1) feed(face());
  assert.ok(state.stages.frontInitial.acceptedFrameCount > 0);
  retryCurrentStage(state);
  assert.equal(state.stages.frontInitial.acceptedFrameCount, 0);
  assert.equal(state.stages.frontInitial.status, "pending");
  assert.equal(state.stageIndex, 0);
});

test("final frontal comparison is consistent for matching samples", () => {
  const { state, completeTurns, completeBlink, completeSmile, feedUntilCaptured } = rig();
  completeTurns();
  completeBlink();
  completeSmile();
  const result = feedUntilCaptured(face());
  assert.equal(result.status, "captured");
  assert.equal(state.complete, true);
  assert.equal(state.finalComparison.consistent, true);
  const session = finalizeScanSession(state);
  assert.equal(session.validation.captureComplete, true);
  assert.equal(session.validation.qualityChecksPassed, true);
});

test("inconsistent final frontal capture triggers one retry, then is recorded honestly", () => {
  const { state, completeTurns, completeBlink, completeSmile, feedUntilCaptured } = rig();
  completeTurns();
  completeBlink();
  completeSmile();
  const shifted = () => face({ cx: 0.53, width: 0.44 });
  let firstAttempt = null;
  for (let index = 0; index < 40; index += 1) {
    firstAttempt = processScanFrame(state, {
      landmarks: shifted(),
      faceCount: 1,
      brightness: 120,
      clippedFraction: 0,
      timestamp: 100 + index * 0.05,
      now: (100 + index * 0.05) * 1000,
      blendshapes: blendshapes()
    });
    if (firstAttempt.status === "retrying" || firstAttempt.stageCaptured) break;
  }
  assert.equal(firstAttempt.status, "retrying");
  assert.equal(state.stages.frontFinal.retries, 1);
  assert.equal(state.captures.frontFinal, undefined);
  let secondAttempt = null;
  for (let index = 0; index < 40; index += 1) {
    secondAttempt = processScanFrame(state, {
      landmarks: shifted(),
      faceCount: 1,
      brightness: 120,
      clippedFraction: 0,
      timestamp: 200 + index * 0.05,
      now: (200 + index * 0.05) * 1000,
      blendshapes: blendshapes()
    });
    if (secondAttempt.stageCaptured) break;
  }
  assert.equal(secondAttempt.status, "captured");
  assert.equal(state.complete, true);
  const session = finalizeScanSession(state);
  assert.equal(session.validation.measurementStability.consistent, false);
  assert.equal(session.validation.qualityChecksPassed, false);
});

test("frontal comparison reports deviation fields", () => {
  const first = { landmarks: face(), pose: { yaw: 0, roll: 0 }, quality: { faceWidth: 0.4 } };
  const second = { landmarks: face({ cx: 0.52 }), pose: { yaw: 1, roll: 1 }, quality: { faceWidth: 0.4 } };
  const comparison = compareFrontalCaptures(first, second);
  assert.equal(comparison.consistent, false);
  assert.ok(comparison.landmarkDeviation > 0);
  assert.ok(comparison.poseDeviation > 0);
});

test("finalized session exposes the structured multi-pose schema", () => {
  const { state } = rig();
  const session = finalizeScanSession(state);
  assert.equal(session.algorithmVersion, "3.0.0");
  assert.equal(session.measurementVersion, MEASUREMENT_VERSION);
  assert.equal(session.scanSessionId, "test-session");
  for (const id of ["frontInitial", "left", "right", "blink", "smile", "frontFinal"]) {
    assert.ok(id in session.captureStages);
  }
  assert.equal(session.sideObservations.left.usableForFrontalGeometry, false);
  assert.equal(session.sideObservations.right.usableForFrontalGeometry, false);
  assert.deepEqual(session.validation.missingStages, ["frontInitial", "left", "right", "blink", "smile", "frontFinal"]);
  assert.match(session.validation.expressionChecks.note, /not secure biometric/i);
});

test("expression scores are read from MediaPipe blendshape categories", () => {
  const scores = expressionScores(blendshapes({ mouthSmileLeft: 0.6, mouthSmileRight: 0.4, eyeBlinkLeft: 0.7, eyeBlinkRight: 0.2 }));
  assert.equal(scores.available, true);
  assert.equal(scores.smileAverage, 0.5);
  assert.equal(scores.blinkMax, 0.7);
  assert.equal(expressionScores(null), null);
});

test("thresholds stay permissive enough for ordinary webcams", () => {
  assert.ok(DEFAULT_THRESHOLDS.minFaceWidth <= 0.22);
  assert.ok(DEFAULT_THRESHOLDS.maxRollFrontal >= 8);
  assert.ok(DEFAULT_THRESHOLDS.turnMinYaw <= 15);
});

function shiftLandmarks(landmarks, dx = 0, dy = 0) {
  return landmarks.map((point) => ({ x: point.x + dx, y: point.y + dy, z: point.z }));
}

function capture(landmarks, options = {}) {
  return {
    status: "captured",
    landmarks,
    aspect: options.aspect ?? 1,
    pose: { yaw: options.yaw ?? 0, roll: options.roll ?? 0, pitch: 0 },
    quality: { faceWidth: options.faceWidth ?? 0.4, stable: true },
    acceptedFrameCount: 8
  };
}

const session = (initial, final, extra = {}) => ({
  captureStages: { frontInitial: initial, frontFinal: final, ...extra }
});

test("metrics are raw deviations and ratios with no fabricated scores", () => {
  const metrics = calculateFacialMetrics(face(), 1);
  assert.ok(metrics);
  assert.equal(metrics.measurementVersion, MEASUREMENT_VERSION);
  assert.equal("symmetryScore" in metrics, false, "no manufactured symmetry percentage");
  assert.equal("asymmetryScore" in metrics, false, "no inverted symmetry score");
  assert.equal("zoneScores" in metrics, false, "no 0-100 zone scores");
  for (const value of Object.values(metrics.asymmetry.zones)) {
    assert.ok(Number.isFinite(value) && value >= 0, "raw deviations are non-negative fractions");
  }
  for (const value of Object.values(metrics.asymmetry.zonePercent)) {
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 100);
  }
  assert.ok(Number.isFinite(metrics.ratios.jawToCheekWidth) && metrics.ratios.jawToCheekWidth > 0);
  assert.ok(Number.isFinite(metrics.ratios.jawToLowerFaceHeight) && metrics.ratios.jawToLowerFaceHeight > 0);
  assert.equal("jawlineScore" in metrics, false, "no arbitrary percentage jawline score");
  assert.equal(metrics.metricStatus.units, "normalized-ratio-not-centimetres");
  assert.equal(calculateFacialMetrics([], 1), null);
});

test("identical landmark input produces identical output", () => {
  const first = calculateFacialMetrics(face(), 1.777);
  const second = calculateFacialMetrics(face(), 1.777);
  assert.deepEqual(first, second);
});

test("missing or invalid landmarks produce an unavailable result", () => {
  assert.equal(calculateFacialMetrics(null, 1), null);
  assert.equal(calculateFacialMetrics(face().slice(0, 454), 1), null);
  const broken = face();
  broken[1] = { x: Number.NaN, y: 0.5, z: 0 };
  assert.equal(calculateFacialMetrics(broken, 1), null);
});

test("missing or invalid landmark 334 makes only the brow deviation unavailable", () => {
  const intact = calculateFacialMetrics(face(), 1);
  assert.ok(intact);
  const variants = [
    undefined,
    null,
    { x: Number.NaN, y: 0.5, z: 0 },
    { x: 0.5, y: Number.POSITIVE_INFINITY, z: 0 }
  ];
  for (const broken of variants) {
    const landmarks = face();
    landmarks[334] = broken;
    const result = calculateFacialMetrics(landmarks, 1);
    assert.ok(result, "the other measurements still calculate");
    assert.equal(result.asymmetry.zones.brows, null, "brow deviation is unavailable, not zero");
    assert.equal(result.asymmetry.zonePercent.brows, null, "brow percentage is unavailable, not zero");
    assert.notEqual(result.asymmetry.zonePercent.brows, 0, "missing data must never be fabricated as zero");
    for (const zone of ["eyes", "nose", "mouth", "jaw", "cheeks"]) {
      assert.equal(result.asymmetry.zones[zone], intact.asymmetry.zones[zone], `${zone} does not depend on landmark 334`);
      assert.ok(Number.isFinite(result.asymmetry.zonePercent[zone]), `${zone} stays available`);
    }
    assert.deepEqual(result.ratios, intact.ratios, "raw proportions do not depend on landmark 334");
    assert.equal(result.faceShapeTendency, intact.faceShapeTendency);
    assert.ok(Number.isFinite(result.asymmetry.medianPercent));
  }

  const missingFace = face();
  missingFace[334] = undefined;
  const metrics = calculateSessionMetrics({
    captureStages: { frontInitial: capture(missingFace), frontFinal: capture(missingFace) }
  }, 1);
  assert.ok(metrics);
  assert.equal(metrics.asymmetry.zones.brows, null);
  assert.equal(metrics.asymmetry.zonePercent.brows, null);
  for (const zone of ["eyes", "nose", "mouth", "jaw", "cheeks"]) {
    assert.ok(Number.isFinite(metrics.asymmetry.zonePercent[zone]), `${zone} remains available in the session aggregate`);
  }
  assert.ok(Number.isFinite(metrics.ratios.jawToCheekWidth));
});

test("camera aspect ratio is applied to horizontal distances", () => {
  const square = calculateFacialMetrics(face({ width: 0.4 }), 1);
  const wide = calculateFacialMetrics(face({ width: 0.4 }), 2);
  assert.ok(wide.measurements.cheekWidth > square.measurements.cheekWidth);
  assert.ok(wide.measurements.cheekWidth / square.measurements.cheekWidth > 1.5);
});

test("the same aspect ratio at different resolutions produces the same ratios", () => {
  const phone = calculateFacialMetrics(face(), 1280 / 720);
  const laptop = calculateFacialMetrics(face(), 640 / 360);
  assert.ok(Math.abs(phone.measurements.cheekWidth - laptop.measurements.cheekWidth) < 1e-9);
  assert.deepEqual(phone.ratios, laptop.ratios);
});

test("small landmark noise does not change the shape tendency", () => {
  const base = calculateFacialMetrics(face(), 1);
  for (const delta of [-0.002, 0.002]) {
    const noisy = calculateFacialMetrics(shiftLandmarks(face(), delta, 0), 1);
    assert.equal(noisy.faceShapeTendency, base.faceShapeTendency);
    assert.equal(noisy.faceShapeConfidence, base.faceShapeConfidence);
  }
});

test("face-shape classification states tendencies and refuses forced categories", () => {
  const longer = classifyFacialShapeGeometry({ faceLength: 16.5, upperFaceWidth: 10, cheekWidth: 10, jawWidth: 10 });
  assert.equal(longer.tendency, "longer");
  assert.equal(longer.confidence, "low");
  const shorter = classifyFacialShapeGeometry({ faceLength: 12, upperFaceWidth: 10, cheekWidth: 10, jawWidth: 10 });
  assert.equal(shorter.tendency, "shorter");
  const intermediate = classifyFacialShapeGeometry({ faceLength: 14, upperFaceWidth: 10, cheekWidth: 10, jawWidth: 10 });
  assert.equal(intermediate.tendency, "intermediate");
  assert.equal(intermediate.confidence, "none");
  assert.match(intermediate.label, /not reliably classifiable/i);
  const invalid = classifyFacialShapeGeometry({ faceLength: 0, upperFaceWidth: 10, cheekWidth: 10, jawWidth: 10 });
  assert.equal(invalid.confidence, "none");
  assert.equal(invalid.tendency, "unavailable");
});

test("classification requires both frontal captures to agree", () => {
  const narrow = capture(face({ width: 0.4 }));
  const wide = capture(face({ width: 0.8 }));
  const metrics = calculateSessionMetrics(session(narrow, wide), 1);
  assert.ok(metrics);
  assert.equal(metrics.classification.confidence, "none");
  assert.match(metrics.classification.label, /not reliably classifiable/i);
  assert.match(metrics.classification.agreement, /disagree/i);
});

test("repeatability compares initial and final frontal captures", () => {
  const base = face();
  const identical = repeatabilityFromCaptures(capture(base), capture(base));
  assert.equal(identical.available, true);
  assert.equal(identical.level, "repeatable");
  assert.equal(identical.consistent, true);

  const moderate = repeatabilityFromCaptures(capture(base), capture(shiftLandmarks(base, 0.01, 0)));
  assert.equal(moderate.level, "moderate");

  const variable = repeatabilityFromCaptures(capture(base), capture(shiftLandmarks(base, 0.03, 0)));
  assert.equal(variable.level, "variable");

  const missing = repeatabilityFromCaptures(capture(base), null);
  assert.equal(missing.available, false);
  assert.equal(missing.level, "unavailable");
});

test("head rotation is reflected in pose deviation, never averaged into geometry", () => {
  const level = compareFrontalCaptures(capture(face(), { yaw: 0 }), capture(face(), { yaw: 0 }));
  const turned = compareFrontalCaptures(capture(face(), { yaw: 0 }), capture(face(), { yaw: 18 }));
  assert.equal(level.poseDeviation, 0);
  assert.ok(turned.poseDeviation >= 18);
  assert.equal(turned.consistent, false);
});

test("side, blink and smile captures never enter frontal geometry", () => {
  const initial = capture(face());
  const final = capture(face());
  const clean = calculateSessionMetrics(session(initial, final), 1);
  const contaminated = calculateSessionMetrics(session(initial, final, {
    left: capture(face({ yaw: 25 }), { yaw: 25 }),
    right: capture(face({ yaw: -25 }), { yaw: -25 }),
    smile: { status: "captured", expressionData: { type: "smile", smileAverage: 0.7 } }
  }), 1);
  assert.deepEqual(contaminated.measurements, clean.measurements);
  assert.deepEqual(contaminated.ratios, clean.ratios);
  assert.deepEqual(contaminated.asymmetry, clean.asymmetry);
});

test("session metrics require at least one frontal capture", () => {
  assert.equal(calculateSessionMetrics(null, 1), null);
  assert.equal(calculateSessionMetrics({ captureStages: {} }, 1), null);
  assert.equal(calculateSessionMetrics({ captureStages: { left: capture(face({ yaw: 20 })) } }, 1), null);
});

test("side observations are pose-only and flagged unusable for frontal geometry", () => {
  const state = createScanState({ now: 0, scanSessionId: "side-session" });
  state.captures.left = capture(face({ yaw: 20 }), { yaw: 20 });
  state.captures.right = capture(face({ yaw: -20 }), { yaw: -20 });
  const summary = finalizeScanSession(state);
  assert.equal(summary.sideObservations.left.usableForFrontalGeometry, false);
  assert.equal(summary.sideObservations.right.usableForFrontalGeometry, false);
  assert.ok(Math.abs(summary.sideObservations.left.pose.yaw) >= 19);
});

test("frame diagnostics count rejections, duplicates and accepts separately", () => {
  const { state, feed } = rig();
  assert.deepEqual(state.frameStats, { accepted: 0, rejected: 0, duplicate: 0, unstable: 0, byReason: {} });
  feed(face(), { brightness: 10 });
  assert.equal(state.frameStats.rejected, 1);
  assert.equal(state.frameStats.byReason["too-dark"], 1);
  const frame = {
    landmarks: face(),
    faceCount: 1,
    brightness: 120,
    clippedFraction: 0,
    now: 10000,
    blendshapes: blendshapes(),
    matrix: null
  };
  processScanFrame(state, { ...frame, timestamp: 10 });
  processScanFrame(state, { ...frame, timestamp: 10 });
  assert.ok(state.frameStats.accepted >= 1);
  assert.ok(state.frameStats.duplicate >= 1);
  const summary = finalizeScanSession(state);
  assert.equal(summary.frameStats.rejected, 1);
  assert.equal(summary.frameStats.duplicate, 1);
});

test("diagnostic report stays sanitized and keeps measurement dimensions separate", () => {
  const initial = capture(face());
  const final = capture(face());
  const stages = { frontInitial: initial, frontFinal: final };
  const metrics = calculateSessionMetrics({ captureStages: stages }, 1);
  const report = buildMeasurementDiagnostic({
    scanSessionId: "diag-1",
    algorithmVersion: ALGORITHM_VERSION,
    measurementVersion: MEASUREMENT_VERSION,
    captureStages: stages,
    frameStats: { accepted: 24, rejected: 3, duplicate: 1, unstable: 0, byReason: { "too-dark": 3 } }
  }, metrics, {
    cameraWidth: 1280,
    cameraHeight: 720,
    aspect: 1.777,
    viewportWidth: 390,
    viewportHeight: 844,
    validationStatus: "valid"
  });
  assert.equal(report.containsImages, false);
  assert.equal(report.containsRawLandmarks, false);
  assert.equal(JSON.stringify(report).includes('"landmarks"'), false, "no raw landmark coordinates");
  assert.equal(report.frames.rejected, 3);
  assert.equal(report.frames.byReason["too-dark"], 3);
  assert.equal(report.camera.width, 1280);
  assert.equal(report.withinSessionAgreement.level, "repeatable");
  assert.ok(report.proportions.initial.ratios.jawToCheekWidth > 0);
  assert.ok(report.stages.frontInitial.landmarkCompleteness.complete);
  assert.ok(report.limitations.length >= 4);
});

test("between-session comparison reports statistics and rejects unusable scans", () => {
  const scans = [
    { scanId: "s1", validationStatus: "valid", ratios: { jawToCheekWidth: 0.8 }, faceShapeTendency: "longer" },
    { scanId: "s2", validationStatus: "valid", ratios: { jawToCheekWidth: 0.9 }, faceShapeTendency: "longer" },
    { scanId: "s3", validationStatus: "valid", ratios: { jawToCheekWidth: 1.0 }, faceShapeTendency: "intermediate" },
    { scanId: "s4", validationStatus: "incomplete", validation: { missingStages: ["frontFinal"] } }
  ];
  const result = compareScanSessions(scans);
  assert.equal(result.scanCount, 4);
  assert.equal(result.comparedCount, 3);
  assert.equal(result.rejected.length, 1);
  assert.match(result.rejected[0].reason, /frontFinal/);
  const stats = result.measurements.jawToCheekWidth;
  assert.equal(stats.count, 3);
  assert.equal(stats.mean, 0.9);
  assert.equal(stats.median, 0.9);
  assert.equal(stats.range, 0.2);
  assert.ok(stats.standardDeviation > 0);
  assert.ok(stats.relativeVariation > 0);
  assert.equal(result.classification.unanimous, false);
  assert.equal(result.classification.counts.longer, 2);
  assert.match(result.distinction, /not the within-session/i);

  const unanimous = compareScanSessions(scans.slice(0, 2));
  assert.equal(unanimous.classification.unanimous, true);
  assert.equal(unanimous.comparedCount, 2);
});

test("browser build stays in sync with the module", () => {
  const source = readFileSync(new URL("./guided-scan.js", import.meta.url), "utf8");
  assert.equal(/^export /m.test(source), false, "browser build must not contain ES module exports");
  const fakeWindow = {};
  new Function("window", source)(fakeWindow);
  const api = fakeWindow.DebloatGuidedScan;
  assert.ok(api);
  for (const name of [
    "SCAN_STAGES", "createScanState", "processScanFrame", "finalizeScanSession",
    "calculateFacialMetrics", "calculateSessionMetrics", "repeatabilityFromCaptures",
    "classifyFacialShapeGeometry", "compareFrontalCaptures", "skipCurrentStage", "retryCurrentStage",
    "buildMeasurementDiagnostic", "compareScanSessions"
  ]) {
    assert.ok(name in api, `browser build is missing ${name}`);
  }
  assert.equal(api.MEASUREMENT_VERSION, MEASUREMENT_VERSION);
  const metrics = api.calculateFacialMetrics(face(), 1);
  assert.equal(metrics.measurementVersion, MEASUREMENT_VERSION);
  assert.equal("symmetryScore" in metrics, false);
});
