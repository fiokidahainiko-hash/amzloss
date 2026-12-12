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
 *     speak({ text, rate, pitch, voice, onend, onerror }): void,
 *     cancel(): void,
 *     addVoicesChangedListener(callback): () => void
 *   }
 */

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

  const supported = Boolean(speech && speech.supported !== false);

  function refreshVoices() {
    try {
      voices = typeof speech?.getVoices === "function" ? speech.getVoices() || [] : [];
    } catch (error) {
      log("getVoices-failed", error);
      voices = [];
    }
    if (voices.length) selectedVoice = selectEnglishVoice(voices);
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
      const finish = () => {
        if (settled) return;
        settled = true;
        try { unsubscribe?.(); } catch (error) { /* ignore */ }
        refreshVoices();
        resolve(voices);
      };
      try {
        unsubscribe = speech.addVoicesChangedListener(finish);
      } catch (error) {
        log("voiceschanged-failed", error);
      }
      setTimeout(finish, Math.max(200, timeoutMs));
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
    generation += 1;
    if (current && current.timer) clearTimeout(current.timer);
    if (current && typeof current.resolve === "function") current.resolve(false);
    current = null;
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
   * Speak one line and resolve when it ends. Bypasses the queue; used for the
   * preparation briefing and countdown where ordering is fixed. Resolves false
   * on unsupported speech, error, cancellation, or a safety timeout.
   */
  function speakBlocking(text, { maxMs = null } = {}) {
    if (!supported || stopped) return Promise.resolve(false);
    const clean = String(text || "").trim();
    if (!clean) return Promise.resolve(false);
    cancelCurrent();
    clearQueue();
    const myGeneration = generation;
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (current && current.resolve === done) current = null;
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), finite(maxMs) ? maxMs : (estimateSpeechDuration(clean) * 1000) + 4500);
      current = { text: clean, priority: VOICE_PRIORITY.HIGH, key: `blocking:${sequenceToken += 1}`, stageId: "prep", resolve: done };
      if (generation !== myGeneration) return;
      try {
        speech.speak({
          text: clean,
          rate,
          pitch,
          voice: selectedVoice,
          onend: () => done(true),
          onerror: (error) => { log("blocking-error", error); done(false); }
        });
      } catch (error) {
        log("blocking-threw", error);
        done(false);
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

  async function initialize(confirmationText = "Voice guidance is ready.") {
    stopped = false;
    if (!supported) {
      initialized = false;
      return { ok: false, reason: "unsupported" };
    }
    refreshVoices();
    // Speak the confirmation synchronously inside the user-gesture task so the
    // browser unlocks audio, then refine the voice list in the background.
    const ok = await speakBlocking(confirmationText, { maxMs: 7000 });
    initialized = ok;
    if (ok) loadAvailableVoices(2500);
    return { ok, reason: ok ? null : "playback-failed" };
  }

  function stop() {
    stopped = true;
    clearQueue();
    cancelCurrent();
  }

  function resume() {
    stopped = false;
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
      rate,
      pitch
    };
  }

  return {
    isSupported: () => supported,
    initialize,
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
    getState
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
