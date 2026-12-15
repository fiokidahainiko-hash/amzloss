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
    "prep-cancel", "prep-ring-progress", "prep-start", "prep-voice-status",
    "prep-voice-retry", "scan-replay", "voice-error", "voice-retry"
  ]) {
    assert.match(scanHtml, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(scanHtml, /GET READY FOR YOUR FACE SCAN/);
  assert.match(scanHtml, /Follow these simple instructions for better-quality facial measurements\./);
});

test("preparation screen lists the five required rules", () => {
  for (const title of ["Lighting", "Camera stability", "Head position", "Face position", "Follow instructions"]) {
    assert.match(scanHtml, new RegExp(`>${title}<`), `missing rule ${title}`);
  }
  assert.match(scanHtml, /Find a well-lit environment\. Make sure light falls evenly on your face\./);
  assert.match(scanHtml, /Keep your phone steady\. Avoid unnecessary camera movement\./);
  assert.match(scanHtml, /Keep your head straight and your face relaxed\. Only turn your head when instructed\./);
  assert.match(scanHtml, /Keep your entire face visible inside the scanning guide\./);
  assert.match(scanHtml, /Listen to the voice coach and follow each step carefully\./);
});

test("there is no mute toggle; voice stays enabled", () => {
  assert.equal(/scan-audio-toggle/.test(scanHtml), false, "the mute toggle must be removed");
  assert.equal(/Voice:\s*off/.test(scanHtml), false);
  assert.match(scanHtml, /Voice guidance ON/);
  assert.equal(/Voice coach active/.test(scanHtml), false);
  assert.match(scanHtml, /Start Face Scan/);
  assert.match(scanHtml, />Replay current instruction</);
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
    "computeAdvisory", "createBrowserSpeechAdapter", "openPrepIntro", "setPrepMode",
    "retryVoiceGuidance"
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
  // Engine reasons are passed straight into the coach, using canonical spoken
  // wording where the coach defines it.
  assert.match(appJs, /announceQualityWarning\(outcome\.reason, canonical\(outcome\.reason\)/);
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

test("preparation screen appears immediately and only starts on a user gesture", () => {
  const initScan = appJs.indexOf("function initScan()");
  const introCall = appJs.indexOf("openPrepIntro()", initScan);
  assert.ok(introCall > initScan, "initScan must open the preparation intro");
  assert.match(appJs, /document\.getElementById\("prep-start"\)\?\.addEventListener\("click"/);
  assert.match(appJs, /if \(scanStartInProgress\) return;/);
  const guard = appJs.indexOf("if (guidedScanRuntime?.running || scanStartInProgress) return;");
  assert.ok(guard > 0, "startCameraScan needs a double-start guard");
});

test("countdown is at least 15 seconds and never starts before preparation finishes", () => {
  const seconds = Number((appJs.match(/const PREPARE_SECONDS = (\d+);/) || [])[1]);
  assert.ok(seconds >= 15, `PREPARE_SECONDS must be at least 15, got ${seconds}`);
  assert.match(appJs, /await Promise\.all\(\[countdownDone, briefingDone\]\)/);
  assert.match(appJs, /runtime\.phase = "verifying"/);
  assert.ok(
    appJs.indexOf('if (runtime.phase !== "scanning")') < appJs.indexOf("guided.processScanFrame(state"),
    "capture must stay blocked until scanning"
  );
});

test("final 3-2-1 waits for real speech instead of racing a timer", () => {
  assert.equal(/Promise\.race\(\[coach\.speakBlocking\(words/.test(appJs), false);
  assert.match(appJs, /await Promise\.all\(\[coach\.speakBlocking\(words\[index\]\), delay\(900\)\]\)/);
  assert.match(appJs, /await Promise\.all\(\[coach\.speakBlocking\(words\[words\.length - 1\]\), delay\(1100\)\]\)/);
});

test("voice status is honest and never claimed when speech is unavailable", () => {
  assert.match(appJs, /setVoiceStatus\(voiceReady \? "Voice guidance ON" : "Voice unavailable"/);
  assert.equal(/setVoiceStatus\("Voice coach active"\)/.test(appJs), false);
  assert.match(appJs, /function showVoiceError\(message\)[\s\S]{0,900}setVoiceStatus\("Voice unavailable", "off"\)/);
  assert.match(appJs, /function hideVoiceError\(\)[\s\S]{0,400}setVoiceStatus\("Voice guidance ON", "on"\)/);
  assert.match(appJs, /id="prep-voice-retry"|getElementById\("prep-voice-retry"\)/);
});

test("voice failure messages report the real browser reason", () => {
  assert.match(appJs, /function voiceFailureMessage\(result\)/);
  assert.match(appJs, /reason === "unsupported"/);
  assert.match(appJs, /reason === "start-timeout"/);
  assert.match(appJs, /reason === "completion-timeout"/);
  assert.match(appJs, /reason === "stopped"/);
  assert.match(appJs, /reason && reason !== "playback-failed"/);
  // The unsupported sentence is reserved for a genuinely missing Web Speech API.
  assert.equal(/Spoken guidance is not available in this browser/.test(appJs), false);
  assert.equal(/support spoken guidance/.test(appJs), false);
});

test("retry is never permanently disabled after a voice failure", () => {
  assert.match(appJs, /function setVoiceRetryEnabled\(enabled\)[\s\S]{0,300}button\.disabled = !enabled/);
  assert.match(appJs, /function showVoiceError\(message\)[\s\S]{0,900}setVoiceRetryEnabled\(true\)/);
  assert.match(appJs, /function hideVoiceError\(\)[\s\S]{0,500}setVoiceRetryEnabled\(true\)/);
  assert.match(appJs, /voiceInitializing = \(async \(\) => \{/);
  assert.match(appJs, /\}\)\(\)\.finally\(\(\) => \{[\s\S]{0,220}setVoiceRetryEnabled\(true\)/);
  assert.match(appJs, /async function retryVoiceGuidance\(\)[\s\S]{0,1200}setVoiceRetryEnabled\(true\)/);
  assert.equal(/prep-voice-retry\.disabled\s*=\s*true/.test(appJs), false, "retry must not be hard-disabled");
});

test("repeated retry taps cannot launch overlapping voice tests", () => {
  assert.match(appJs, /async function retryVoiceGuidance\(\) \{\s*if \(voiceInitializing\) return;/);
  assert.match(appJs, /if \(voiceInitializing\) return voiceInitializing;/);
  assert.match(appJs, /async function retryVoiceGuidance\(\)[\s\S]{0,500}coach\.resume\(\)/);
  assert.match(appJs, /async function retryVoiceGuidance\(\)[\s\S]{0,900}const ok = await ensureVoiceReady\(\)/);
});

test("a paused speech engine and real playback events are handled", () => {
  assert.match(appJs, /isPaused: \(\) => Boolean\(supported && synth\.paused\)/);
  assert.match(appJs, /resume: \(\) => \{[\s\S]{0,220}synth\.resume\(\)/);
  assert.match(appJs, /utterance\.onstart = \(\) => onstart\?\.\(\)/);
  assert.match(appJs, /currentUtterance = utterance/);
  assert.match(appJs, /if \(synth\.paused\) synth\.resume\(\)/);
});

test("development voice diagnostics are gated away from ordinary users", () => {
  assert.match(appJs, /function initVoiceDiagnostics\(\)/);
  assert.match(appJs, /params\.get\("voiceDebug"\) === "1"/);
  assert.match(appJs, /localhost\|127\\\.0\\\.0\\\.1\|\\\[::1\\\]/);
  assert.match(appJs, /window\.DebloatVoiceDiagnostics = voiceDiagnostics/);
  assert.match(appJs, /function voiceSupportSnapshot\(\)/);
  for (const field of ["speechSynthesis", "speechSynthesisUtterance", "paused", "voiceCount"]) {
    assert.match(appJs, new RegExp(field), `diagnostics should report ${field}`);
  }
  assert.match(appJs, /await coach\.testPlayback\("Welcome to Debloat\. Your voice guidance is working\."\)/);
  assert.match(appJs, /initVoiceDiagnostics\(\)/);
});

test("development measurement diagnostics stay local and gated", () => {
  assert.match(appJs, /function measurementDiagnosticsEnabled\(\)/);
  assert.match(appJs, /params\.get\("measureDebug"\) === "1"/);
  assert.match(appJs, /window\.DebloatMeasurementDiagnostics = \{/);
  assert.match(appJs, /const MEASUREMENT_DIAGNOSTIC_KEY = "debloatMeasurementDiagnostics"/);
  assert.match(appJs, /guided\.buildMeasurementDiagnostic\(summary, sessionMetrics/);
  assert.match(appJs, /function downloadMeasurementDiagnostics\(\)/);
  assert.match(appJs, /containsRawLandmarks: false/);
  assert.match(appJs, /initMeasurementDiagnostics\(\)/);
  // The diagnostic must never be attached to the AI request payload.
  const aiStart = appJs.indexOf("async function generateRoutine()");
  const aiEnd = appJs.indexOf("function initResults()", aiStart);
  assert.ok(aiStart > 0 && aiEnd > aiStart, "AI routine generation must be present");
  const aiPrompt = appJs.slice(aiStart, aiEnd);
  assert.match(aiPrompt, /contract\.generateRoutine\(\{/);
  assert.match(aiPrompt, /scan: scanResults/);
  assert.equal(/buildMeasurementDiagnostic|debloatMeasurementDiagnostics|DebloatMeasurementDiagnostics/.test(aiPrompt), false);

  const contract = read("ai-contract.mjs");
  const contextStart = contract.indexOf("export function buildScanContext");
  const contextEnd = contract.indexOf("export function buildRoutineRequest", contextStart);
  assert.ok(contextStart > 0 && contextEnd > contextStart, "scan prompt context builder must be present");
  const scanContext = contract.slice(contextStart, contextEnd);
  assert.equal(/buildMeasurementDiagnostic|debloatMeasurementDiagnostics|DebloatMeasurementDiagnostics|frameStats|captureStages|rawLandmarks/.test(scanContext), false);
});

test("classic browser builds are isolated so their helper names cannot collide", () => {
  const guidedJs = read("guided-scan.js");
  const voiceJs = read("voice-coach.js");
  assert.match(guidedJs, /\(function \(\) \{\s*"use strict";/);
  assert.match(voiceJs, /\(function \(\) \{\s*"use strict";/);
  assert.ok(guidedJs.trimEnd().endsWith("})();"), "guided-scan.js must close its IIFE");
  assert.ok(voiceJs.trimEnd().endsWith("})();"), "voice-coach.js must close its IIFE");
});


test("camera or model failure hides the preparation overlay so the error is visible", () => {
  assert.match(appJs, /function guidedScanFail\(error, fallbackMessage\)[\s\S]{0,900}showPrepOverlay\(false\)/);
  assert.match(appJs, /startButton\.textContent = "Retry Face Scan/);
});

test("the completion line is the required wording", () => {
  assert.match(appJs, /COMPLETION_MESSAGE/);
  assert.match(appJs, /Excellent! Your facial captures are complete\. We are now analyzing your measurements\./);
});
