import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BRIEFING_SEGMENTS,
  COUNTDOWN_WORDS,
  QUALITY_MESSAGES,
  STAGE_INSTRUCTIONS,
  VOICE_PRIORITY,
  createVoiceCoach,
  estimateSpeechDuration,
  selectEnglishVoice
} from "./voice-coach.mjs";

function fakeSpeech({ supported = true, voices = [
  { name: "Google US English", lang: "en-US" },
  { name: "Voix Francaise", lang: "fr-FR" }
] } = {}) {
  const adapter = {
    supported,
    voices,
    spoken: [],
    cancels: 0,
    last: null,
    getVoices() { return adapter.voices; },
    speak(utterance) {
      adapter.last = utterance;
      adapter.spoken.push(utterance.text);
    },
    cancel() { adapter.cancels += 1; },
    addVoicesChangedListener() { return () => {}; }
  };
  return adapter;
}

function manualClock(start = 1000) {
  let value = start;
  const now = () => value;
  now.advance = (ms) => { value += ms; };
  return now;
}

function makeCoach(overrides = {}) {
  const speech = overrides.speech || fakeSpeech();
  const now = overrides.now || manualClock();
  const coach = createVoiceCoach({ speech, now, rate: 0.97 });
  return { coach, speech, now };
}

test("estimateSpeechDuration grows with longer text and never returns zero", () => {
  const short = estimateSpeechDuration("Move a little closer.");
  const long = estimateSpeechDuration("Find a well-lit environment. Make sure light falls evenly on your face. Avoid standing with a bright light directly behind you.");
  assert.ok(long > short);
  assert.ok(short > 0);
  assert.ok(estimateSpeechDuration("") > 0);
});

test("selectEnglishVoice prefers an English voice over a non-English one", () => {
  const chosen = selectEnglishVoice([
    { name: "Voix Francaise", lang: "fr-FR" },
    { name: "Google US English", lang: "en-US" }
  ]);
  assert.equal(chosen.name, "Google US English");
  const fallback = selectEnglishVoice([{ name: "Any Voice", lang: "de-DE" }]);
  assert.equal(fallback.name, "Any Voice");
  assert.equal(selectEnglishVoice([]), null);
});

test("unsupported speech reports unsupported instead of pretending", async () => {
  const { coach } = makeCoach({ speech: fakeSpeech({ supported: false }) });
  const result = await coach.initialize();
  assert.deepEqual(result, { ok: false, reason: "unsupported" });
  assert.equal(coach.isSupported(), false);
});

test("initialize speaks a confirmation and reports success on end", async () => {
  const { coach, speech } = makeCoach();
  const promise = coach.initialize("Voice guidance is ready.");
  assert.equal(speech.spoken[0], "Voice guidance is ready.");
  speech.last.onend();
  const result = await promise;
  assert.deepEqual(result, { ok: true, reason: null });
  assert.equal(coach.getState().initialized, true);
  coach.stop();
});

test("initialize reports playback failure when no end event arrives", async () => {
  const { coach, speech } = makeCoach();
  const promise = coach.initialize("Hello.");
  assert.equal(speech.spoken.length, 1);
  speech.last.onerror(new Error("blocked"));
  const result = await promise;
  assert.deepEqual(result, { ok: false, reason: "playback-failed" });
  coach.stop();
});

test("announceStageChange speaks the mapped stage instruction", () => {
  const { coach, speech } = makeCoach();
  coach.announceStageChange("left");
  assert.equal(speech.spoken.at(-1), STAGE_INSTRUCTIONS.left);
  // An identical key is deduped while it is still speaking.
  assert.equal(coach.speakInstruction(STAGE_INSTRUCTIONS.left, { key: "stage:left", stageId: "left" }), false);
  coach.stop();
});

test("replaying the current stage restarts the instruction instead of ignoring it", () => {
  const { coach, speech } = makeCoach();
  coach.announceStageChange("frontInitial");
  const before = speech.spoken.length;
  assert.equal(coach.replayCurrent("frontInitial"), true);
  assert.equal(speech.spoken.length, before + 1);
  assert.equal(speech.spoken.at(-1), STAGE_INSTRUCTIONS.frontInitial);
  coach.stop();
});

test("high priority warning preempts a normal instruction", () => {
  const { coach, speech } = makeCoach();
  coach.announceStageChange("left");
  const cancelsBefore = speech.cancels;
  coach.announceQualityWarning("too-dark", null, "left");
  assert.ok(speech.cancels > cancelsBefore, "normal instruction should be cancelled");
  assert.equal(speech.spoken.at(-1), QUALITY_MESSAGES["too-dark"]);
  coach.stop();
});

test("normal guidance does not interrupt an active high priority warning", () => {
  const { coach, speech } = makeCoach();
  coach.announceQualityWarning("no-face", null, "left");
  const cancelsBefore = speech.cancels;
  coach.speakInstruction("A gentle reminder.", { stageId: "left" });
  assert.equal(speech.cancels, cancelsBefore, "normal guidance must not cancel high priority");
  assert.equal(coach.getState().queued, 1);
  speech.last.onend();
  assert.equal(speech.spoken.at(-1), "A gentle reminder.");
  coach.stop();
});

test("repeated warnings are throttled by their cooldown", () => {
  const { coach, speech, now } = makeCoach();
  coach.announceQualityWarning("too-dark", null, "left");
  speech.last.onend();
  assert.equal(coach.announceQualityWarning("too-dark", null, "left"), false, "same warning is suppressed by cooldown");
  now.advance(5000);
  assert.equal(coach.announceQualityWarning("too-dark", null, "left"), true, "allowed again after cooldown");
  coach.stop();
});

test("cancelling obsolete instructions drops other-stage chatter but keeps high warnings", () => {
  const { coach, speech } = makeCoach();
  coach.announceQualityWarning("tracking-lost", null, "left");
  coach.cancelObsoleteInstructions("right");
  assert.equal(coach.getState().currentKey, "warn:tracking-lost", "high warning survives a stage change");

  coach.stop();
  const second = makeCoach();
  second.coach.announceStageChange("left");
  const cancelsBefore = second.speech.cancels;
  second.coach.cancelObsoleteInstructions("right");
  assert.ok(second.speech.cancels > cancelsBefore, "normal instruction for old stage is cancelled");
  second.coach.stop();
});

test("capture success is kept when the next stage is announced", () => {
  const { coach, speech } = makeCoach();
  coach.announceCaptureSuccess("Perfect! This position has been captured.", "left");
  assert.equal(coach.announceStageChange("left"), true);
  assert.equal(coach.getState().currentKey, "success:left");
  assert.equal(coach.getState().queued, 1, "next stage instruction waits behind success");
  speech.last.onend();
  assert.equal(speech.spoken.at(-1), STAGE_INSTRUCTIONS.left);
  coach.stop();
});

test("stop cancels speech and blocks new utterances", () => {
  const { coach, speech } = makeCoach();
  coach.announceStageChange("blink");
  coach.stop();
  assert.ok(speech.cancels > 0);
  assert.equal(coach.speakInstruction("Should not speak."), false);
});

test("priority ordering: high warnings drain before queued normal guidance", () => {
  const { coach, speech } = makeCoach();
  // Occupy the channel with a high warning, queue two normal lines, then add a high one.
  coach.announceQualityWarning("no-face", null, "left");
  coach.speakInstruction("Normal one.", { stageId: "left", force: true });
  coach.speakInstruction("Normal two.", { stageId: "left", force: true });
  coach.announceQualityWarning("too-far", null, "left");
  speech.last.onend();
  assert.equal(speech.spoken.at(-1), QUALITY_MESSAGES["too-far"], "queued high warning drains before normal lines");
  coach.stop();
});

test("briefing and countdown scripts are complete", () => {
  assert.ok(BRIEFING_SEGMENTS.length >= 8);
  assert.deepEqual(COUNTDOWN_WORDS, ["Three.", "Two.", "One.", "Let's begin!"]);
  for (const id of ["frontInitial", "left", "right", "blink", "smile", "frontFinal"]) {
    assert.ok(STAGE_INSTRUCTIONS[id] && STAGE_INSTRUCTIONS[id].length > 10);
  }
  assert.equal(VOICE_PRIORITY.HIGH > VOICE_PRIORITY.NORMAL, true);
});

test("browser build stays in sync and exposes the coach API", () => {
  const source = readFileSync(new URL("./voice-coach.js", import.meta.url), "utf8");
  assert.equal(/^export /m.test(source), false, "browser build must not contain ES module exports");
  const fakeWindow = {};
  new Function("window", source)(fakeWindow);
  const api = fakeWindow.DebloatVoiceCoach;
  assert.ok(api);
  for (const name of ["createVoiceCoach", "estimateSpeechDuration", "selectEnglishVoice", "STAGE_INSTRUCTIONS", "QUALITY_MESSAGES", "BRIEFING_SEGMENTS", "COUNTDOWN_WORDS"]) {
    assert.ok(name in api, `browser build is missing ${name}`);
  }
  assert.equal(typeof api.createVoiceCoach, "function");
});
