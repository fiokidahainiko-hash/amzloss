import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const scanHtml = read("scan.html");
const appJs = read("app.js");
const surveyHtml = read("survey.html");
const swJs = read("sw.js");

test("scan page includes the preparation overlay and required controls", () => {
  for (const id of [
    "prep-overlay", "prep-title", "prep-countdown", "prep-status",
    "prep-cancel", "prep-ring-progress", "scan-replay", "voice-error", "voice-retry"
  ]) {
    assert.match(scanHtml, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(scanHtml, /GET READY FOR YOUR FACE SCAN/);
});

test("there is no mute toggle; voice stays enabled", () => {
  assert.equal(/scan-audio-toggle/.test(scanHtml), false, "the mute toggle must be removed");
  assert.equal(/Voice:\s*off/.test(scanHtml), false);
});

test("scripts load in order: scanner engine, voice coach, app", () => {
  const guided = scanHtml.indexOf("guided-scan.js");
  const voice = scanHtml.indexOf("voice-coach.js");
  const app = scanHtml.indexOf("app.js");
  assert.ok(guided > 0 && voice > guided && app > voice, "voice-coach.js must load after guided-scan.js and before app.js");
});

test("app.js defines the preparation and voice integration entry points", () => {
  for (const name of [
    "handleStartClick", "beginPreparation", "runFinalCountdown", "finishPreparation",
    "beginGuidedScanning", "syncVoiceForOutcome", "ensureVoiceReady", "replayCurrentInstruction",
    "computeAdvisory", "createBrowserSpeechAdapter"
  ]) {
    assert.match(appJs, new RegExp(`(async )?function ${name}\\(`), `missing ${name}()`);
  }
});

test("legacy toggle-based speech code is gone", () => {
  assert.equal(/guidedScanAudioEnabled/.test(appJs), false);
  assert.equal(/guidedScanLastSpoken/.test(appJs), false);
  assert.equal(/guidedScanInstruction\(/.test(appJs), false);
});

test("capture state machine only runs in the scanning phase", () => {
  const scanningGuard = appJs.indexOf('if (runtime.phase !== "scanning")');
  const processCall = appJs.indexOf("guided.processScanFrame(state");
  assert.ok(scanningGuard > 0, "missing phase guard");
  assert.ok(processCall > scanningGuard, "processScanFrame must come after the scanning-phase guard");
  assert.match(appJs, /runtime\.phase = "verifying"/);
  assert.match(appJs, /beginPreparation\(runtime\)/);
});

test("survey completion hands off without discarding answers", () => {
  assert.match(appJs, /localStorage\.setItem\("userProfile"/);
  assert.match(appJs, /localStorage\.setItem\("debloatScanPending", "1"\)/);
  assert.match(appJs, /window\.location\.href = "scan\.html"/);
  assert.match(surveyHtml, /id="survey-form"/);
});

test("voice coach is initialised from the start gesture before the camera", () => {
  const ensureIndex = appJs.indexOf("await ensureVoiceReady()");
  const cameraIndex = appJs.indexOf("await getGuidedCameraStream()");
  assert.ok(ensureIndex > 0 && cameraIndex > ensureIndex, "voice must initialise before the camera stream request");
});

test("service worker caches the voice coach and uses a fresh cache name", () => {
  assert.match(swJs, /\/voice-coach\.js/);
  assert.match(swJs, /const CACHE_NAME = 'debloat-v\d+';/);
  const version = Number((swJs.match(/const CACHE_NAME = 'debloat-v(\d+)'/) || [])[1]);
  assert.ok(version >= 5, "cache version must be bumped for this release");
});

test("spoken warnings are derived from real detection reasons, not timers", () => {
  // Engine reasons are passed straight into the coach.
  assert.match(appJs, /announceQualityWarning\(outcome\.reason, outcome\.instruction/);
  assert.match(appJs, /announceQualityWarning\("tracking-lost"/);
  assert.match(appJs, /announceQualityWarning\("blur"/);
  assert.match(appJs, /announceQualityWarning\("too-fast"/);
  // Capture success only fires on a validated stageCaptured outcome.
  assert.match(appJs, /if \(outcome\?\.stageCaptured\)[\s\S]{0,120}announceCaptureSuccess/);
});

test("replay uses the canonical current-stage instruction", () => {
  assert.match(appJs, /coach\.replayCurrent\(stageDefinition\.id, text\)/);
});

test("cancelling preparation returns the user to the survey", () => {
  assert.match(appJs, /id="prep-cancel"|getElementById\("prep-cancel"\)/);
  assert.match(appJs, /interruptPreparation\(guidedScanRuntime\)[\s\S]{0,240}window\.location\.href = "survey\.html"/);
});

test("page visibility changes safely pause and resume the voice coach", () => {
  assert.match(appJs, /document\.addEventListener\("visibilitychange"/);
  assert.match(appJs, /getVoiceCoach\(\)\?\.stop\(\)/);
  assert.match(appJs, /getVoiceCoach\(\)\?\.resume\(\)/);
  assert.match(appJs, /window\.addEventListener\("pagehide"/);
});
