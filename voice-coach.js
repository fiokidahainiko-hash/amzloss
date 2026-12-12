/* Generated from voice-coach.mjs. Edit the .mjs file and regenerate; do not edit by hand. */
/*
 * Debloat Voice Coach (pure, framework-free, testable).
 *
 * The browser build `voice-coach.js` is generated from this file and exposes
 * `window.DebloatVoiceCoach`. This module owns the speech queue, priority,
 * cooldowns and wording. It never touches the DOM, the camera, or MediaPipe, and
 * it talks to the browser through an injected speech adapter so the queue can
 * be unit-tested deterministically.
 *
 * Speech adapter contract (implemented in app.js):
 *   {
 *     supported: boolean,
 *     getVoices(): SpeechSynthesisVoice[],
 *     speak({ text, rate, pitch, voice, onstart, onend, onerror }): void,
 *     cancel(): void,
 *     isPaused(): boolean,
 *     resume(): void,
 *     addVoicesChangedListener(callback): () => void
 *   }
 */

(function () {
  "use strict";

const VOICE_PRIORITY = { NORMAL: 1, HIGH: 2 };

const DEFAULT_SPEECH_RATE = 0.97;
const DEFAULT_SPEECH_PITCH = 1;

const STAGE_INSTRUCTIONS = {
  frontInitial: "Look directly at the camera. Keep your head straight and your face relaxed.",
  left: "Slowly turn your head to your left. Hold that position while we capture your face.",
  right: "Now slowly turn your head to your right.",
  blink: "Look forward and blink naturally once.",
  smile: "Give the camera a gentle natural smile.",
  frontFinal: "Return your head to the center and relax your face."
};

const QUALITY_MESSAGES = {
  "no-face": "I cannot clearly detect your face. Please position yourself inside the guide.",
  "multiple-faces": "Please make sure only one face is visible.",
  "too-far": "Move a little closer to the camera.",
  "too-close": "Move slightly farther away.",
  "too-dark": "Your face is too dark. Please move to a brighter area.",
  "too-bright": "The lighting is too strong. Please avoid direct light on your face.",
  "off-centre": "Please center your face inside the scanning guide.",
  "not-frontal": "Please face the camera directly.",
  roll: "Keep your head upright and level.",
  pitch: "Keep your head level, looking straight ahead.",
  "wrong-direction": "Please turn in the direction shown on your screen.",
  "turn-more": "Turn a little further in the direction shown on your screen.",
  unstable: "Please hold still for a moment.",
  "eyes-closed": "Keep your eyes open and look at the camera.",
  "not-neutral": "Please relax your expression.",
  "blendshapes-unavailable": "This expression check is unavailable on this device.",
  blur: "The camera image is not clear. Please hold your phone steady.",
  "tracking-lost": "I lost track of your face. Please return to the scanning guide.",
  "too-fast": "Slow down. Make the movement gently.",
  "frontal-inconsistency": "Please hold the same position while we repeat the final capture."
};

const BRIEFING_SEGMENTS = [
  "Welcome to your Debloat facial scan.",
  "Before we begin, please listen carefully.",
  "First, find a well-lit environment. Good lighting is important because it helps the camera capture your facial features clearly.",
  "Make sure the light falls evenly on your face. Avoid standing with a bright light directly behind you.",
  "Next, keep your phone steady and position your face inside the scanning guide.",
  "Please avoid unnecessary head movements. Only turn your head when I specifically instruct you to do so.",
  "Keep your face visible and follow every instruction carefully.",
  "Do not rush the movements.",
  "Your lighting, positioning and cooperation help us obtain better-quality measurements.",
  "Your scan is about to begin. Get ready!"
];

const COUNTDOWN_WORDS = ["Three.", "Two.", "One.", "Let's begin!"];

const COMPLETION_MESSAGE = "Excellent! Your facial captures are complete. We are now analyzing your measurements.";

const finite = (value) => Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Estimate how long a line takes to speak. Used only to size safety timeouts and
 * the captions-only fallback, never to cut a real utterance short.
 */
function estimateSpeechDuration(text, wordsPerMinute = 155) {
  const clean = String(text || "").trim();
  if (!clean) return 0.6;
  const words = clean.split(/\s+/).filter(Boolean).length;
  const sentences = (clean.match(/[.!?]+/g) || []).length || 1;
  const base = (words / Math.max(60, wordsPerMinute)) * 60;
  return Math.max(0.6, base + sentences * 0.28);
}

function selectEnglishVoice(voices) {
  const list = Array.isArray(voices) ? voices.filter((voice) => voice && typeof voice.name === "string") : [];
  if (!list.length) return null;
  const english = list.filter((voice) => /^en([-_]|$)/i.test(String(voice.lang || "")));
  const pool = english.length ? english : list;
  const preferred = [
    /google us english/i,
    /microsoft (aria|jenny|zira|guy|davis)/i,
    /\bsamantha\b/i,
    /\bkaren\b/i,
    /\bdaniel\b/i,
    /\balex\b/i,
    /\bmale\b/i,
    /english/i
  ];
  for (const pattern of preferred) {
    const match = pool.find((voice) => pattern.test(voice.name));
    if (match) return match;
  }
  return pool[0];
}

function createVoiceCoach(options = {}) {
  const speech = options.speech || null;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  let rate = finite(options.rate) ? clamp(options.rate, 0.7, 1.2) : DEFAULT_SPEECH_RATE;
  let pitch = finite(options.pitch) ? clamp(options.pitch, 0.5, 1.6) : DEFAULT_SPEECH_PITCH;
  const defaultWarningCooldown = finite(options.warningCooldownMs) ? options.warningCooldownMs : 4500;
  const log = typeof options.logger === "function" ? options.logger : () => {};

  let voices = [];
  let selectedVoice = null;
  let current = null;
  let queue = [];
  let cooldowns = new Map();
  let generation = 0;
  let stopped = false;
  let initialized = false;
  let sequenceToken = 0;
  let lastAttempt = null;

  const supported = Boolean(speech && speech.supported !== false);

  function refreshVoices() {
    try {
      voices = typeof speech?.getVoices === "function" ? speech.getVoices() || [] : [];
    } catch (error) {
      log("getVoices-failed", error);
      voices = [];
    }
    if (voices.length) {
      const chosen = selectEnglishVoice(voices);
      if (chosen) selectedVoice = chosen;
    }
    return voices;
  }

  function loadAvailableVoices(timeoutMs = 3000) {
    refreshVoices();
    if (voices.length) return Promise.resolve(voices);
    if (!supported || typeof speech.addVoicesChangedListener !== "function") {
      return Promise.resolve(voices);
    }
    return new Promise((resolve) => {
      let settled = false;
      let unsubscribe = null;
      let timer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try { unsubscribe?.(); } catch (error) { /* ignore */ }
        refreshVoices();
        resolve(voices);
      };
      try {
        unsubscribe = speech.addVoicesChangedListener(finish);
      } catch (error) {
        log("voiceschanged-failed", error);
      }
      timer = setTimeout(finish, Math.max(200, timeoutMs));
    });
  }

  function isCoolingDown(key) {
    const until = cooldowns.get(key);
    return finite(until) && until > now();
  }

  function markCooldown(key, ms) {
    if (ms > 0) cooldowns.set(key, now() + ms);
  }

  function drain() {
    if (current || stopped) return;
    if (!queue.length) return;
    // Highest priority first, then insertion order.
    queue.sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq));
    const next = queue.shift();
    start(next);
  }

  function start(item) {
    current = item;
    const myGeneration = generation;
    const maxMs = finite(item.maxMs) ? item.maxMs : (estimateSpeechDuration(item.text) * 1000) + 4500;
    item.timer = setTimeout(() => {
      if (generation === myGeneration && current === item) {
        log("utterance-timeout", item.key);
        finish(item, myGeneration);
      }
    }, maxMs);
    try {
      speech.speak({
        text: item.text,
        rate,
        pitch,
        voice: selectedVoice,
        onend: () => finish(item, myGeneration),
        onerror: (error) => { log("utterance-error", { key: item.key, error }); finish(item, myGeneration); }
      });
    } catch (error) {
      log("speak-threw", error);
      finish(item, myGeneration);
    }
  }

  function finish(item, myGeneration) {
    if (myGeneration !== generation || current !== item) return;
    if (item.timer) clearTimeout(item.timer);
    current = null;
    if (typeof item.resolve === "function") item.resolve(true);
    drain();
  }

  function cancelCurrent() {
    const wasBlocking = Boolean(current && String(current.key).startsWith("blocking:"));
    generation += 1;
    if (current && current.timer) clearTimeout(current.timer);
    if (current && typeof current.resolve === "function") current.resolve(false);
    current = null;
    if (wasBlocking && lastAttempt) lastAttempt.cancelled = true;
    try { speech?.cancel?.(); } catch (error) { log("cancel-failed", error); }
  }

  function clearQueue() {
    for (const item of queue) {
      if (typeof item.resolve === "function") item.resolve(false);
    }
    queue = [];
  }

  /**
   * Queue an utterance. Higher priority preempts lower priority. Equal-priority
   * normal chatter replaces itself so the queue never grows into a backlog.
   */
  function enqueue(text, { priority = VOICE_PRIORITY.NORMAL, key = null, stageId = null, force = false, cooldownMs = 0, maxMs = null } = {}) {
    if (!supported || stopped) return false;
    const clean = String(text || "").trim();
    if (!clean) return false;
    const dedupeKey = key || clean;

    if (!force) {
      if (current && current.key === dedupeKey) return false;
      if (queue.some((item) => item.key === dedupeKey)) return false;
      if (isCoolingDown(dedupeKey)) return false;
    }

    const item = { text: clean, priority, key: dedupeKey, stageId, seq: sequenceToken += 1, maxMs, resolve: null };
    markCooldown(dedupeKey, cooldownMs);

    if (!current) {
      start(item);
      return true;
    }

    if (priority > current.priority) {
      // Preempt. Keep whatever is queued so useful guidance still follows.
      cancelCurrent();
      start(item);
      return true;
    }

    if (priority === VOICE_PRIORITY.HIGH) {
      // Never stack high-priority warnings; keep only the freshest.
      queue = queue.filter((entry) => entry.priority === VOICE_PRIORITY.HIGH && entry.key !== dedupeKey);
      queue.push(item);
      return true;
    }

    // Normal priority: drop any older queued normal item so we do not lag behind.
    queue = queue.filter((entry) => entry.priority === VOICE_PRIORITY.HIGH);
    queue.push(item);
    if (queue.length > 3) queue.shift();
    return true;
  }

  function speakInstruction(text, opts = {}) {
    return enqueue(text, { ...opts, priority: VOICE_PRIORITY.NORMAL });
  }

  function speakPriorityInstruction(text, opts = {}) {
    return enqueue(text, { ...opts, priority: VOICE_PRIORITY.HIGH });
  }

  function cancelObsoleteInstructions(nextStageId) {
    queue = queue.filter((item) => item.stageId === nextStageId);
    if (current && current.stageId !== nextStageId && current.priority === VOICE_PRIORITY.NORMAL) {
      cancelCurrent();
    }
  }

  function announceStageChange(stageId, text) {
    const message = text || STAGE_INSTRUCTIONS[stageId] || STAGE_INSTRUCTIONS.frontInitial;
    // If we are still speaking the same stage instruction, restart it cleanly for
    // replay/retry instead of silently ignoring the request.
    if (current && current.key === `stage:${stageId}`) cancelCurrent();
    cancelObsoleteInstructions(stageId);
    return speakInstruction(message, { key: `stage:${stageId}`, stageId, force: true, cooldownMs: 0 });
  }

  function announceCaptureSuccess(text, stageId = null) {
    return speakInstruction(text || "Perfect! This position has been captured.", {
      key: `success:${stageId || "stage"}`,
      stageId,
      cooldownMs: 1200
    });
  }

  function announceQualityWarning(code, text, stageId = null) {
    const message = text || QUALITY_MESSAGES[code] || QUALITY_MESSAGES["no-face"];
    return speakPriorityInstruction(message, {
      key: `warn:${code}`,
      stageId,
      cooldownMs: defaultWarningCooldown
    });
  }

  function announceScanCompletion(text) {
    return speakInstruction(text || "Your scan has been completed successfully.", {
      key: "scan-complete",
      stageId: "complete",
      force: true,
      cooldownMs: 0
    });
  }

  /**
   * Speak one line and resolve when it genuinely ends. Bypasses the queue; used
   * for the preparation briefing, countdown, and the real playback test.
   *
   * Resolution rules:
   * - true only after the browser fires `onend`.
   * - false on unsupported speech, an utterance error, cancellation, or a
   *   generous safety timeout.
   * - The safety timeout never calls cancel(); it only reports that completion
   *   or start never arrived, so it cannot cut a playing utterance short.
   */
  function speakBlocking(text, { maxMs = null } = {}) {
    const clean = String(text || "").trim();
    if (!supported || stopped) {
      lastAttempt = {
        text: clean,
        requested: false,
        started: false,
        ended: false,
        completed: false,
        cancelled: false,
        error: supported ? "stopped" : "unsupported",
        voice: selectedVoice ? selectedVoice.name : null
      };
      return Promise.resolve(false);
    }
    if (!clean) {
      lastAttempt = {
        text: clean,
        requested: false,
        started: false,
        ended: false,
        completed: false,
        cancelled: false,
        error: "empty-text",
        voice: selectedVoice ? selectedVoice.name : null
      };
      return Promise.resolve(false);
    }

    // Only cancel when there is actually something active or queued. Calling
    // speechSynthesis.cancel() immediately before the first utterance can make
    // some browsers silently drop that utterance.
    if (current || queue.length) {
      cancelCurrent();
      clearQueue();
    }

    const myGeneration = generation;
    const requestedAt = now();
    const attempt = {
      text: clean,
      requested: true,
      started: false,
      ended: false,
      completed: false,
      cancelled: false,
      error: null,
      voice: selectedVoice ? selectedVoice.name : null,
      voiceLang: selectedVoice ? selectedVoice.lang : null,
      startedAtMs: null,
      completedAtMs: null
    };
    lastAttempt = attempt;

    return new Promise((resolve) => {
      let settled = false;
      const done = (ok, extra = {}) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        attempt.completed = ok;
        Object.assign(attempt, extra);
        if (ok) attempt.completedAtMs = now() - requestedAt;
        if (current && current.resolve === done) current = null;
        resolve(ok);
      };
      const safetyMs = finite(maxMs)
        ? maxMs
        : Math.max(8000, (estimateSpeechDuration(clean) * 1000 * 1.7) + 5000);
      const timer = setTimeout(() => {
        log("blocking-timeout", { text: clean, started: attempt.started });
        done(false, { error: attempt.started ? "completion-timeout" : "start-timeout" });
      }, safetyMs);
      current = {
        text: clean,
        priority: VOICE_PRIORITY.HIGH,
        key: `blocking:${sequenceToken += 1}`,
        stageId: "prep",
        resolve: done
      };
      if (generation !== myGeneration) {
        done(false, { error: "cancelled", cancelled: true });
        return;
      }
      try {
        speech.speak({
          text: clean,
          rate,
          pitch,
          voice: selectedVoice,
          onstart: () => {
            attempt.started = true;
            attempt.startedAtMs = now() - requestedAt;
          },
          onend: () => {
            attempt.ended = true;
            done(true);
          },
          onerror: (error) => {
            const reason = typeof error === "string"
              ? error
              : (error?.error || error?.message || "speech-error");
            attempt.error = reason;
            log("blocking-error", { text: clean, reason });
            done(false, {
              error: reason,
              cancelled: /cancel|interrupt/i.test(reason)
            });
          }
        });
      } catch (error) {
        attempt.error = error?.message || String(error);
        log("blocking-threw", error);
        done(false, { error: attempt.error });
      }
    });
  }

  async function speakSequence(segments, { onSegment = null, maxMsPerSegment = null } = {}) {
    const list = Array.isArray(segments) ? segments : [segments];
    for (const segment of list) {
      if (stopped) return false;
      const text = String(segment || "").trim();
      if (!text) continue;
      if (typeof onSegment === "function") onSegment(text);
      const ok = await speakBlocking(text, { maxMs: maxMsPerSegment });
      if (!ok) return false;
    }
    return true;
  }

  function replayCurrent(stageId, text) {
    return announceStageChange(stageId, text);
  }

  function enginePaused() {
    try {
      if (typeof speech?.isPaused === "function") return Boolean(speech.isPaused());
      return Boolean(speech && speech.paused);
    } catch (error) {
      log("paused-check-failed", error);
      return false;
    }
  }

  function resumeEngine() {
    try {
      if (typeof speech?.resume === "function") speech.resume();
    } catch (error) {
      log("resume-failed", error);
    }
  }

  function getDiagnostics() {
    return {
      supported,
      initialized,
      paused: enginePaused(),
      voiceCount: voices.length,
      selectedVoice: selectedVoice ? { name: selectedVoice.name, lang: selectedVoice.lang } : null,
      speaking: Boolean(current),
      currentKey: current ? current.key : null,
      queued: queue.length,
      lastAttempt: lastAttempt ? { ...lastAttempt } : null,
      rate,
      pitch
    };
  }

  /**
   * Genuine playback test. Success requires the browser to fire `onend`; calling
   * speak() is not enough. An empty voice list is allowed: the browser then uses
   * its default voice.
   */
  async function testPlayback(text = "Welcome to Debloat. Your voice guidance is working.") {
    stopped = false;
    if (!supported) {
      initialized = false;
      return { ok: false, reason: "unsupported", diagnostics: getDiagnostics() };
    }
    resumeEngine();
    refreshVoices();
    const ok = await speakBlocking(text);
    initialized = ok;
    return {
      ok,
      reason: ok ? null : (lastAttempt?.error || "playback-failed"),
      diagnostics: getDiagnostics()
    };
  }

  async function initialize(confirmationText = "Voice guidance is ready.") {
    // Speak immediately inside the user-gesture task. Waiting for
    // voiceschanged before the first utterance can lose the audio unlock, so the
    // default voice is used when the list is still empty and voices are refined
    // in the background afterwards.
    const result = await testPlayback(confirmationText);
    if (result.ok) loadAvailableVoices(2500);
    return result;
  }

  function stop() {
    stopped = true;
    clearQueue();
    cancelCurrent();
  }

  function resume() {
    stopped = false;
    resumeEngine();
    return supported;
  }

  function setRate(value) {
    if (finite(value)) rate = clamp(value, 0.7, 1.2);
  }
  function setPitch(value) {
    if (finite(value)) pitch = clamp(value, 0.5, 1.6);
  }

  function getState() {
    return {
      supported,
      initialized,
      speaking: Boolean(current),
      queued: queue.length,
      currentKey: current ? current.key : null,
      voiceName: selectedVoice ? selectedVoice.name : null,
      voiceLang: selectedVoice ? selectedVoice.lang : null,
      voiceCount: voices.length,
      paused: enginePaused(),
      lastAttempt: lastAttempt ? { ...lastAttempt } : null,
      rate,
      pitch
    };
  }

  return {
    isSupported: () => supported,
    initialize,
    testPlayback,
    loadAvailableVoices,
    speakInstruction,
    speakPriorityInstruction,
    cancelObsoleteInstructions,
    announceStageChange,
    announceCaptureSuccess,
    announceQualityWarning,
    announceScanCompletion,
    speakBlocking,
    speakSequence,
    replayCurrent,
    stop,
    resume,
    setRate,
    setPitch,
    getState,
    getDiagnostics
  };
}

window.DebloatVoiceCoach = {
  VOICE_PRIORITY,
  DEFAULT_SPEECH_RATE,
  DEFAULT_SPEECH_PITCH,
  STAGE_INSTRUCTIONS,
  QUALITY_MESSAGES,
  BRIEFING_SEGMENTS,
  COUNTDOWN_WORDS,
  COMPLETION_MESSAGE,
  estimateSpeechDuration,
  selectEnglishVoice,
  createVoiceCoach
};
})();
