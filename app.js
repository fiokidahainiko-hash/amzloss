/*
 * Camera capability and privacy fallback.
 * This file only requests a local camera preview. No image or video data is uploaded.
 */

/* PWA installation is handled by the shared pwa-install.js module. */

function showCameraWarning(message) {
  const warning = document.getElementById("camera-warning");
  const container = document.getElementById("camera-container");
  const qrTarget = document.getElementById("qrcode");
  const error = document.getElementById("error-message");
  const profile = encodeURIComponent(localStorage.getItem("userProfile") || "{}");
  const qrUrl = `https://amzloss.com/scan.html?profile=${profile}`;

  if (container) container.hidden = true;
  if (error && message) {
    error.textContent = message;
    error.hidden = false;
  }
  if (!warning) return;
  warning.hidden = false;

  if (qrTarget) qrTarget.innerHTML = "";

  if (qrTarget && typeof QRCode !== "undefined") {
    new QRCode(qrTarget, {
      text: qrUrl,
      width: 152,
      height: 152,
      colorDark: "#182238",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M
    });
  }
}

function showCameraError(message) {
  const error = document.getElementById("error-message");
  const warning = document.getElementById("camera-warning");
  if (warning) warning.hidden = true;
  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
}

const userProfile = {};

function initSurvey() {
  const form = document.getElementById("survey-form");
  if (!form) return;

  const steps = [...form.querySelectorAll(".survey-step")];
  const nextButton = document.getElementById("next-btn");
  const backButton = document.getElementById("prev-btn");
  const submitButton = document.getElementById("survey-submit");
  const error = document.getElementById("survey-error");
  const count = document.getElementById("question-count");
  const percent = document.getElementById("progress-percent");
  const progress = document.getElementById("progress-bar");
  let currentStep = 0;

  if (!steps.length || !nextButton || !backButton || !submitButton) return;

  const fieldForStep = (step) => steps[step]?.querySelector("input:checked");

  function showStep(index) {
    currentStep = Math.max(0, Math.min(index, steps.length - 1));
    steps.forEach((step, stepIndex) => {
      step.hidden = stepIndex !== currentStep;
      step.classList.toggle("is-active", stepIndex === currentStep);
    });

    const questionNumber = currentStep + 1;
    const percentage = Math.round((questionNumber / steps.length) * 100);
    if (count) count.textContent = `Question ${questionNumber} of ${steps.length}`;
    if (percent) percent.textContent = `${percentage}%`;
    if (progress) progress.style.width = `${percentage}%`;
    
    backButton.hidden = currentStep === 0;
    nextButton.hidden = currentStep === steps.length - 1;
    submitButton.hidden = currentStep !== steps.length - 1;
    if (error) error.hidden = true;
  }

  document.body.addEventListener("click", (event) => {
    const next = event.target.closest("#next-btn, .next-btn");
    const previous = event.target.closest("#prev-btn, .prev-btn");

    if (next) {
      if (!fieldForStep(currentStep)) {
        if (error) error.hidden = false;
        return;
      }
      showStep(currentStep + 1);
    }

    if (previous) {
      showStep(currentStep - 1);
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!fieldForStep(currentStep)) {
      if (error) error.hidden = false;
      return;
    }

    Object.keys(userProfile).forEach((key) => delete userProfile[key]);
    new FormData(form).forEach((value, key) => {
      userProfile[key] = value;
    });
    // Survey answers are preserved here before any authentication step, so a
    // new account never has to repeat the questionnaire.
    localStorage.setItem("userProfile", JSON.stringify(userProfile));
    // Signal to the scan page that the survey just completed so it can present
    // the preparation flow immediately without discarding any answers.
    localStorage.setItem("debloatScanPending", "1");

    const bridge = window.DebloatSupabase;
    if (bridge?.isReady?.()) {
      const session = await bridge.getSession();
      if (!session?.user) {
        // Keep the answers and send the visitor through real authentication.
        window.location.href = "account.html?next=scan.html&from=survey";
        return;
      }
    }
    window.location.href = "scan.html";
  });

  form.querySelectorAll("input").forEach((input) => {
    input.addEventListener("change", () => {
      if (error) error.hidden = true;
      if (currentStep < steps.length - 1) {
        window.setTimeout(() => showStep(currentStep + 1), 180);
      }
    });
  });

  showStep(0);
  promptCloudConsentIfSignedIn();
}

const getExerciseEngine = () => window.DebloatExerciseEngine || null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function exerciseDurationLabel(exercise) {
  if (Number.isFinite(Number(exercise?.durationSeconds))) return `${Math.max(1, Math.round(Number(exercise.durationSeconds) / 60))} min`;
  return escapeHtml(exercise?.duration || "As comfortable");
}

function exerciseCardHtml(rawExercise, library) {
  const exercise = library.get(rawExercise?.exerciseId) || library.get(rawExercise?.id) || rawExercise || {};
  const steps = Array.isArray(exercise.steps) && exercise.steps.length
    ? `<ol style="margin:8px 0 0 18px;padding:0;color:#d7deea;line-height:1.6;">${exercise.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>`
    : `<p style="color:#a0abc0;margin:6px 0 0;">${escapeHtml(exercise.instructions || "Move slowly and stay within a comfortable range.")}</p>`;
  return `<article class="exercise-card" style="background:#121826;border:1px solid #2a3449;border-left:4px solid #00e5ff;padding:20px;border-radius:10px;">
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">
      <div><h4 style="color:#fff;margin:0 0 4px;font-size:1.05rem;">${escapeHtml(exercise.name || "Gentle facial exercise")}</h4><p style="color:#a0abc0;margin:0;font-size:.9rem;">${escapeHtml(exercise.purpose || "Gentle facial wellness practice.")}</p></div>
      <span style="color:#b829ff;font-weight:700;font-size:.82rem;white-space:nowrap;">${exerciseDurationLabel(exercise)}</span>
    </div>
    <p style="color:#8fa0bd;margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;">How to do it</p>
    ${steps}
    ${exercise.startingPosition ? `<p style="color:#a0abc0;margin:10px 0 0;font-size:.85rem;"><strong style="color:#fff;">Start:</strong> ${escapeHtml(exercise.startingPosition)}</p>` : ""}
    ${exercise.breathing ? `<p style="color:#a0abc0;margin:6px 0 0;font-size:.85rem;"><strong style="color:#fff;">Breathing:</strong> ${escapeHtml(exercise.breathing)}</p>` : ""}
    ${exercise.safety ? `<p style="color:#ffb4b4;margin:6px 0 0;font-size:.85rem;"><strong>Stop if:</strong> ${escapeHtml(exercise.safety)}</p>` : ""}
    <p style="color:#7f8ca3;margin:10px 0 0;font-size:.74rem;">${escapeHtml(exercise.evidence || "general self-care")} · difficulty: ${escapeHtml(exercise.difficulty || "gentle")} · ${escapeHtml(exercise.reviewStatus || "awaiting qualified review")}</p>
  </article>`;
}

function routineDays(routine) {
  return Array.isArray(routine?.days)
    ? routine.days.filter((day) => Array.isArray(day?.exercises) && day.exercises.length)
    : [];
}

function routineLibrary() {
  return new Map((window.DebloatExerciseEngine?.EXERCISE_LIBRARY || []).map((exercise) => [exercise.id, exercise]));
}

function routineTabsHtml(daysData) {
  return daysData.map((day, index) => `<button class="day-tab ${index === 0 ? "active" : ""}" type="button" data-day-index="${index}">Day ${escapeHtml(day.dayNumber || index + 1)}</button>`).join("");
}

function routineDayHtml(routine, daysData, selectedIndex, library) {
  const day = daysData[selectedIndex];
  if (!day) return "";
  const cards = (day.exercises || []).map((exercise) => exerciseCardHtml(exercise, library)).join("");
  const reasons = routine.selectedReason ? `<p style="color:#a0abc0;margin:0 0 8px;font-size:.9rem;">${escapeHtml(routine.selectedReason)}</p>` : "";
  const safety = Array.isArray(routine.safetyNotes) && routine.safetyNotes.length
    ? `<p style="color:#ffb4b4;margin:0 0 8px;font-size:.85rem;">${routine.safetyNotes.map(escapeHtml).join(" ")}</p>` : "";
  const evidence = routine.evidenceNote ? `<p style="color:#7f8ca3;margin:0 0 18px;font-size:.78rem;">${escapeHtml(routine.evidenceNote)}</p>` : "";
  return `<h2 style="color:#00e5ff;margin-bottom:5px;">Day ${escapeHtml(day.dayNumber || selectedIndex + 1)}: ${escapeHtml(day.focus || "Your guided practice")}</h2>
    <p style="color:#a0abc0;margin:0 0 14px;">${escapeHtml(day.duration || "A short, gentle session")} · ${(day.exercises || []).length} exercise(s)</p>
    ${reasons}${safety}${evidence}
    <button type="button" class="primary-button" data-start-day="${selectedIndex}" style="margin-bottom:20px;">Start this routine →</button>
    <div class="exercise-list" style="display:flex;flex-direction:column;gap:15px;">${cards}</div>`;
}

function routineSectionHtml(routine) {
  const daysData = routineDays(routine);
  if (!daysData.length) {
    return {
      daysData,
      tabsHtml: "",
      dayHtml: `<p style="color:#a0abc0;">No routine is available yet. Complete the survey and a validated scan to generate one.</p>`
    };
  }
  return {
    daysData,
    tabsHtml: routineTabsHtml(daysData),
    dayHtml: routineDayHtml(routine, daysData, 0, routineLibrary())
  };
}

function scopedElement(root, id) {
  if (root && root !== document && typeof root.querySelector === "function") {
    const found = root.querySelector(`#${id}`);
    if (found) return found;
  }
  return document.getElementById(id);
}

function bindRoutineInteractions(routine, root = document) {
  const daysData = routineDays(routine);
  if (!daysData.length) return;
  const tabsContainer = scopedElement(root, "day-tabs");
  const exerciseContainer = scopedElement(root, "exercise-container");
  if (!tabsContainer || !exerciseContainer) return;
  const library = routineLibrary();
  function showDay(selectedIndex) {
    const tabs = typeof tabsContainer.querySelectorAll === "function"
      ? tabsContainer.querySelectorAll(".day-tab")
      : [];
    Array.from(tabs || []).forEach((tab, index) => {
      if (tab?.classList) tab.classList.toggle("active", index === selectedIndex);
    });
    exerciseContainer.innerHTML = routineDayHtml(routine, daysData, selectedIndex, library);
  }
  tabsContainer.onclick = (event) => {
    const button = event.target && typeof event.target.closest === "function"
      ? event.target.closest("[data-day-index]")
      : null;
    if (!button) return;
    const index = Number(button.dataset.dayIndex);
    if (Number.isInteger(index) && daysData[index]) showDay(index);
  };
  exerciseContainer.onclick = (event) => {
    const button = event.target && typeof event.target.closest === "function"
      ? event.target.closest("[data-start-day]")
      : null;
    if (!button) return;
    const day = daysData[Number(button.dataset.startDay)];
    if (!day) return;
    try {
      localStorage.setItem("debloatSelectedDay", JSON.stringify(day));
      localStorage.setItem("debloatRoutine", JSON.stringify(routine));
    } catch (error) {
      console.warn("[Routine] Could not save the selected day.", error);
    }
    window.location.href = "exercise.html";
  };
}

function renderRoutine(routine, options = {}) {
  const root = options.root || document;
  const tabsContainer = scopedElement(root, "day-tabs");
  const exerciseContainer = scopedElement(root, "exercise-container");
  if (!tabsContainer || !exerciseContainer) return;
  const markup = routineSectionHtml(routine);
  tabsContainer.innerHTML = markup.tabsHtml;
  exerciseContainer.innerHTML = markup.dayHtml;
  if (markup.daysData.length) bindRoutineInteractions(routine, root);
}

/*
 * Balance scores are derived transparently from the same raw left-right zone
 * deviations (percent of cheek width). The underlying deviation calculations
 * are unchanged; lower raw deviation maps to a higher balance score.
 */
const BALANCE_SCORE_FORMULA_NOTE = "Balance score = 100 - (raw deviation % × 10), clamped to 0-100. It is derived from the same raw landmark deviation, not attractiveness or a medical measure.";
const DEFAULT_REPEATABILITY_THRESHOLDS = {
  frontalConsistencyLandmark: 0.022,
  frontalConsistencyPose: 4.5,
  frontalConsistencyRatio: 0.06
};

function balanceScoreFromDeviation(rawPercent) {
  if (rawPercent === null || rawPercent === undefined) return null;
  const value = Number(rawPercent);
  if (!Number.isFinite(value)) return null;
  return Math.round(Math.max(0, Math.min(100, 100 - value * 10)));
}

function balanceBadgeLabel(score) {
  if (score === null || score === undefined) return "Not available";
  if (score >= 90) return "Excellent";
  if (score >= 75) return "Good";
  if (score >= 50) return "Fair";
  return "Needs Work";
}

function balanceBadgeClass(score) {
  if (score === null || score === undefined) return "not-available";
  if (score >= 90) return "excellent";
  if (score >= 75) return "good";
  if (score >= 50) return "fair";
  return "needs-work";
}

function normalizeRepeatabilityLevel(repeatability) {
  if (!repeatability || repeatability.available === false) return "unavailable";
  if (repeatability.level === "repeatable" || repeatability.level === "moderate" || repeatability.level === "variable") {
    return repeatability.level;
  }
  const label = String(repeatability.label || "").toLowerCase();
  if (label.includes("moderate")) return "moderate";
  if (label.includes("variable")) return "variable";
  if (label.includes("repeatable") && !label.includes("not")) return "repeatable";
  if (repeatability.level === "good" || repeatability.level === "high") return "repeatable";
  return "unavailable";
}

function repeatabilityAgreementScore(repeatability) {
  if (!repeatability || repeatability.available === false) return null;
  let severity = Number(repeatability.severity);
  if (!Number.isFinite(severity) || severity <= 0) {
    const storedThresholds = repeatability.thresholds && typeof repeatability.thresholds === "object"
      ? repeatability.thresholds
      : {};
    const landmarkLimit = Number(storedThresholds.frontalConsistencyLandmark ?? storedThresholds.landmarkDeviation ?? DEFAULT_REPEATABILITY_THRESHOLDS.frontalConsistencyLandmark);
    const poseLimit = Number(storedThresholds.frontalConsistencyPose ?? storedThresholds.poseDeviation ?? DEFAULT_REPEATABILITY_THRESHOLDS.frontalConsistencyPose);
    const ratioLimit = Number(storedThresholds.frontalConsistencyRatio ?? storedThresholds.ratioDeviation ?? DEFAULT_REPEATABILITY_THRESHOLDS.frontalConsistencyRatio);
    const landmark = Number(repeatability.landmarkDeviation);
    const pose = Number(repeatability.poseDeviation);
    const ratio = Number(repeatability.ratioDeviation);
    const validLimits = landmarkLimit > 0 && poseLimit > 0 && ratioLimit > 0;
    if (validLimits && Number.isFinite(landmark) && Number.isFinite(pose) && Number.isFinite(ratio)) {
      severity = Math.max(landmark / landmarkLimit, pose / poseLimit, ratio / ratioLimit);
    }
  }
  if (!Number.isFinite(severity) || severity <= 0) return null;
  return Math.round(Math.max(0, Math.min(100, 100 / severity)));
}

/*
 * The repeatability ring shows a numeric agreement score derived from the
 * stored within-session severity ratio, alongside the honest qualitative
 * level. It never displays an averaged zone score.
 */
const REPEATABILITY_LABELS = {
  repeatable: "Repeatable",
  moderate: "Moderate",
  variable: "Variable",
  unavailable: "Not available"
};
const REPEATABILITY_PROGRESS = {
  repeatable: 1,
  moderate: 0.66,
  variable: 0.33,
  unavailable: 0
};

function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (error) {
    return false;
  }
}

function canAnimateScoreNumbers() {
  return !prefersReducedMotion()
    && typeof window.requestAnimationFrame === "function"
    && typeof window.cancelAnimationFrame === "function"
    && typeof window.IntersectionObserver === "function";
}

function countUpScore(element, targetValue, finalText) {
  if (!element) return;
  const numeric = Number(targetValue);
  if (!Number.isFinite(numeric) || !canAnimateScoreNumbers()) {
    element.textContent = finalText;
    return;
  }
  if (element._debloatCountFrame && typeof window.cancelAnimationFrame === "function") {
    window.cancelAnimationFrame(element._debloatCountFrame);
  }
  const suffix = String(finalText).replace(/^-?\d+(?:\.\d+)?/, "");
  const nowFn = typeof performance !== "undefined" && performance && typeof performance.now === "function"
    ? () => performance.now()
    : () => Date.now();
  const startedAt = nowFn();
  const duration = 760;
  element.textContent = `0${suffix}`;
  const tick = (frameTime) => {
    const elapsed = Math.max(0, Number(frameTime || 0) - startedAt);
    const progress = Math.min(1, elapsed / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    if (progress < 1) {
      element.textContent = `${Math.round(numeric * eased)}${suffix}`;
      element._debloatCountFrame = window.requestAnimationFrame(tick);
    } else {
      element.textContent = finalText;
      element._debloatCountFrame = null;
    }
  };
  element._debloatCountFrame = window.requestAnimationFrame(tick);
}

let metricBarObserver = null;

function animateMetricBars() {
  if (metricBarObserver && typeof metricBarObserver.disconnect === "function") {
    metricBarObserver.disconnect();
  }
  metricBarObserver = null;
  const queryAll = (selector) => (typeof document.querySelectorAll === "function" ? Array.from(document.querySelectorAll(selector)) : []);
  const cards = queryAll(".metric-card");
  const revealAll = () => queryAll(".metric-fill").forEach((fill) => fill.classList && fill.classList.remove("is-pending"));
  if (!cards.length) {
    revealAll();
    return;
  }
  if (prefersReducedMotion() || typeof window.IntersectionObserver !== "function") {
    revealAll();
    return;
  }
  const revealCard = (card) => {
    if (!card || typeof card.querySelector !== "function") return;
    const fill = card.querySelector(".metric-fill");
    if (!fill || !fill.classList) return;
    const index = Math.max(0, cards.indexOf(card));
    window.setTimeout(() => fill.classList.remove("is-pending"), Math.min(index, 5) * 80);
  };
  metricBarObserver = new window.IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      revealCard(entry.target);
      if (observer && typeof observer.unobserve === "function") observer.unobserve(entry.target);
    });
  }, { threshold: 0.2 });
  cards.forEach((card) => metricBarObserver.observe(card));
}

function animateHarmonyRing(score) {
  const ring = document.getElementById("harmony-overall-ring");
  if (!ring) return;
  const circumference = 2 * Math.PI * 52;
  const fraction = score === null || score === undefined
    ? 0
    : Math.max(0, Math.min(100, Number(score))) / 100;
  const target = circumference * (1 - fraction);
  ring.style.strokeDasharray = `${circumference}`;
  const reducedMotion = prefersReducedMotion();
  if (reducedMotion || typeof window.requestAnimationFrame !== "function") {
    ring.style.strokeDashoffset = `${target}`;
    return;
  }
  ring.style.strokeDashoffset = `${circumference}`;
  window.requestAnimationFrame(() => { ring.style.strokeDashoffset = `${target}`; });
}

function animateRepeatabilityRing(repeatability, agreementScore) {
  const valueElement = document.getElementById("overall-score-val");
  const levelElement = document.getElementById("overall-level");
  const ring = document.getElementById("overall-ring");
  if (!valueElement) return;
  const circumference = 2 * Math.PI * 52;
  const level = normalizeRepeatabilityLevel(repeatability);
  const score = agreementScore === undefined ? repeatabilityAgreementScore(repeatability) : agreementScore;
  const marker = `${level}:${score === null || score === undefined ? "" : score}`;
  const reducedMotion = prefersReducedMotion();
  // Wait until the report container is visible so the loading animation is seen.
  const content = document.getElementById("content");
  if (content && content.hidden) return;
  const scoreText = score === null || score === undefined ? "--" : `${score}%`;
  if (valueElement.dataset.value === marker) {
    valueElement.textContent = scoreText;
    if (levelElement) levelElement.textContent = REPEATABILITY_LABELS[level];
    return;
  }
  valueElement.dataset.value = marker;
  valueElement.textContent = scoreText;
  if (levelElement) levelElement.textContent = REPEATABILITY_LABELS[level];

  const ringContainer = document.querySelector(".consistency-ring");
  if (ringContainer) {
    ringContainer.setAttribute(
      "aria-label",
      `Frontal capture repeatability: ${REPEATABILITY_LABELS[level]}${score === null || score === undefined ? "" : `, agreement score ${score}%`}`
    );
  }

  const fraction = score === null || score === undefined
    ? REPEATABILITY_PROGRESS[level]
    : Math.max(0, Math.min(100, Number(score))) / 100;

  const apply = () => {
    if (ring) {
      ring.style.strokeDasharray = `${circumference}`;
      const offset = circumference * (1 - fraction);
      if (reducedMotion || score === null || score === undefined || typeof window.requestAnimationFrame !== "function") {
        ring.style.strokeDashoffset = `${offset}`;
      } else {
        ring.style.strokeDashoffset = `${circumference}`;
        window.requestAnimationFrame(() => { ring.style.strokeDashoffset = `${offset}`; });
      }
    }
    if (score === null || score === undefined) valueElement.textContent = scoreText;
    else countUpScore(valueElement, score, scoreText);
    if (levelElement) levelElement.textContent = REPEATABILITY_LABELS[level];
  };

  // Let the report become visible before starting the loading animation.
  window.setTimeout(apply, 120);
}

const EXPECTED_MEASUREMENT_VERSION = "3.1.0";

function renderAnalysisScorecard(legacyInput = null, options = {}) {
  if (!document.getElementById("overall-score-val")) return;

  const storedMode = options.mode === "stored";
  let scanResults = options.scanResults || {};
  if (!options.scanResults) {
    try {
      scanResults = JSON.parse(localStorage.getItem("scanResults") || "{}");
    } catch (error) {
      console.warn("[Results] Could not read scan results.", error);
    }
  }
  const meta = options.meta && typeof options.meta === "object" ? options.meta : {};
  const measurementVersion = String(meta.measurementVersion || scanResults.measurementVersion || "");
  const supportedFormat = measurementVersion === EXPECTED_MEASUREMENT_VERSION;
  const validationStatus = meta.validationStatus || scanResults.validationStatus;
  const acceptedFrameCount = meta.acceptedFrameCount !== undefined && meta.acceptedFrameCount !== null
    ? Number(meta.acceptedFrameCount)
    : Number(scanResults.acceptedFrameCount);
  const liveHasValidScan = scanResults.validationStatus === "valid" && Number(scanResults.acceptedFrameCount) > 0 && supportedFormat;
  const storedAcceptedOk = (meta.acceptedFrameCount === undefined || meta.acceptedFrameCount === null)
    && (scanResults.acceptedFrameCount === undefined || scanResults.acceptedFrameCount === null)
    ? true
    : Number.isFinite(acceptedFrameCount) && acceptedFrameCount > 0;
  const storedHasValidScan = validationStatus === "valid" && storedAcceptedOk;
  const hasValidScan = storedMode ? storedHasValidScan : liveHasValidScan;
  const missingText = storedMode ? "Not available in this scan" : "Not available";
  const numberOrNull = (value) => (hasValidScan && value !== null && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null);
  const zones = ["eyes", "nose", "mouth", "jaw", "brows", "cheeks"];
  const zoneLabels = { eyes: "Eye level", nose: "Nose deviation", mouth: "Mouth parity", jaw: "Jaw landmarks", brows: "Brow alignment", cheeks: "Cheek landmarks" };
  const zonePercent = hasValidScan ? (scanResults.asymmetry?.zonePercent || {}) : {};

  // Report header: original scan date, measurement version and quality indicator.
  const dateElement = document.getElementById("report-scan-date");
  if (dateElement) {
    const timestampValue = scanResults.timestamp || meta.timestamp || null;
    const timestamp = timestampValue ? new Date(timestampValue) : null;
    dateElement.textContent = timestamp && !Number.isNaN(timestamp.getTime())
      ? `Scan ${timestamp.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`
      : "Scan date unavailable";
  }
  const versionElement = document.getElementById("report-scan-version");
  if (versionElement) {
    versionElement.textContent = measurementVersion
      ? `Measurement v${measurementVersion}`
      : (storedMode ? "Measurement version not available in this scan" : "Measurement version unavailable");
  }
  const repeatability = hasValidScan ? (scanResults.repeatability || meta.repeatability || null) : null;
  const repeatabilityLevel = normalizeRepeatabilityLevel(repeatability);
  const agreementScore = repeatabilityAgreementScore(repeatability);
  const qualityElement = document.getElementById("report-scan-quality");
  if (qualityElement) {
    if (!hasValidScan) {
      qualityElement.textContent = storedMode
        ? "Not available in this scan"
        : (scanResults.validationStatus === "valid" ? "Stored scan uses an older format" : "No validated scan");
      qualityElement.dataset.tone = "unavailable";
    } else if (repeatabilityLevel === "unavailable") {
      qualityElement.textContent = "Validated \u00b7 repeatability unavailable";
      qualityElement.dataset.tone = "moderate";
    } else {
      qualityElement.textContent = `Validated \u00b7 ${REPEATABILITY_LABELS[repeatabilityLevel]}`;
      qualityElement.dataset.tone = repeatabilityLevel === "repeatable" ? "good" : "moderate";
    }
  }

  const faceShapeElement = document.getElementById("ui-face-shape");
  const faceShapeNote = document.getElementById("harmony-face-shape-note");
  const faceShapeValue = scanResults.faceShape
    || scanResults.classification?.label
    || meta.classification?.label
    || meta.classification_confidence?.label
    || null;
  if (faceShapeElement) {
    if (!hasValidScan || !faceShapeValue) {
      faceShapeElement.textContent = missingText;
    } else {
      const confidence = (scanResults.faceShapeConfidence || meta.classification?.confidence || meta.classification_confidence?.confidence) === "low"
        ? " \u00b7 heuristic tendency"
        : "";
      faceShapeElement.textContent = `${faceShapeValue}${confidence}`;
    }
  }
  if (faceShapeNote) {
    faceShapeNote.textContent = hasValidScan && faceShapeValue
      ? "Heuristic tendency only; not a definitive face-shape category."
      : `${missingText}.`;
  }

  const zoneBalance = {};
  zones.forEach((zone) => {
    const value = numberOrNull(zonePercent[zone]);
    const score = hasValidScan ? balanceScoreFromDeviation(value) : null;
    zoneBalance[zone] = score;
    const bar = document.getElementById(`bar-${zone}`);
    const label = document.getElementById(`val-${zone}`);
    const badge = document.getElementById(`badge-${zone}`);
    const raw = document.getElementById(`raw-${zone}`);
    if (bar) {
      bar.style.width = score === null ? "0%" : `${Math.max(0, Math.min(100, score))}%`;
      bar.title = "Bar length equals the balance score derived from the raw left-right deviation. It is not attractiveness or a medical measure.";
    }
    if (label) {
      if (score === null) label.textContent = missingText;
      else countUpScore(label, score, `${score}%`);
    }
    const markerElement = document.getElementById(`marker-${zone}`);
    if (markerElement) {
      const markerState = score === null ? "none" : score >= 85 ? "excellent" : score < 70 ? "prioritise" : "none";
      markerElement.dataset.marker = markerState;
      markerElement.textContent = markerState === "prioritise" ? "Prioritise" : "";
    }
    if (badge) {
      badge.textContent = score === null ? missingText : balanceBadgeLabel(score);
      badge.className = `metric-badge badge ${balanceBadgeClass(score)}`;
      badge.title = score === null
        ? "This measurement is not available from a supported validated scan."
        : "Balance score derived from the raw deviation: Smaller means the paired landmarks were more level in this capture. This is not attractiveness, beauty, or a medical measure.";
    }
    if (raw) {
      raw.textContent = value === null
        ? `Raw deviation: ${missingText}`
        : `Raw deviation: ${value.toFixed(2)}% of cheek width (lower is better)`;
    }
  });

  const jawRaw = numberOrNull(zonePercent.jaw);
  const jawBalance = hasValidScan ? balanceScoreFromDeviation(jawRaw) : null;
  const jawScoreElement = document.getElementById("ui-jawline-score");
  if (jawScoreElement) {
    if (jawBalance === null) jawScoreElement.textContent = missingText;
    else countUpScore(jawScoreElement, jawBalance, `${jawBalance}%`);
  }
  const jawMarker = document.getElementById("marker-jawline");
  if (jawMarker) {
    const jawMarkerState = jawBalance === null ? "none" : jawBalance >= 85 ? "excellent" : jawBalance < 70 ? "prioritise" : "none";
    jawMarker.dataset.marker = jawMarkerState;
    jawMarker.textContent = jawMarkerState === "prioritise" ? "Prioritise" : "";
  }
  const jawNote = document.getElementById("harmony-jawline-note");
  if (jawNote) {
    jawNote.textContent = jawRaw === null
      ? `${missingText}.`
      : `Derived from raw jaw landmark deviation (${jawRaw.toFixed(2)}% of cheek width).`;
  }
  const jawlineElement = document.getElementById("ui-jawline");
  const jawlineRatio = numberOrNull(scanResults.ratios?.jawToCheekWidth);
  if (jawlineElement) jawlineElement.textContent = jawlineRatio === null ? missingText : jawlineRatio.toFixed(2);

  const measuredBalances = zones.map((zone) => zoneBalance[zone]).filter((score) => score !== null);
  const medianAsymmetry = numberOrNull(scanResults.asymmetry?.medianPercent);
  let asymmetryBalance = hasValidScan ? balanceScoreFromDeviation(medianAsymmetry) : null;
  let asymmetrySource = asymmetryBalance === null ? null : "median";
  if (asymmetryBalance === null && measuredBalances.length) {
    asymmetryBalance = Math.round(measuredBalances.reduce((total, score) => total + score, 0) / measuredBalances.length);
    asymmetrySource = "zones";
  }
  const asymmetryElement = document.getElementById("ui-asymmetry-score");
  if (asymmetryElement) {
    if (asymmetryBalance === null) asymmetryElement.textContent = missingText;
    else countUpScore(asymmetryElement, asymmetryBalance, `${asymmetryBalance}%`);
  }
  const asymmetryMarker = document.getElementById("marker-asymmetry");
  if (asymmetryMarker) {
    const asymmetryMarkerState = asymmetryBalance === null ? "none" : asymmetryBalance >= 85 ? "excellent" : asymmetryBalance < 70 ? "prioritise" : "none";
    asymmetryMarker.dataset.marker = asymmetryMarkerState;
    asymmetryMarker.textContent = asymmetryMarkerState === "prioritise" ? "Prioritise" : "";
  }
  const asymmetryNote = document.getElementById("harmony-asymmetry-note");
  if (asymmetryNote) {
    if (asymmetrySource === "median") {
      asymmetryNote.textContent = `Derived from stored median asymmetry (${medianAsymmetry.toFixed(2)}% of cheek width).`;
    } else if (asymmetrySource === "zones") {
      asymmetryNote.textContent = "Average of available zone balance scores.";
    } else {
      asymmetryNote.textContent = `${missingText}.`;
    }
  }
  const overallHarmony = measuredBalances.length
    ? Math.round(measuredBalances.reduce((total, score) => total + score, 0) / measuredBalances.length)
    : null;
  const overallScoreElement = document.getElementById("harmony-overall-score");
  if (overallScoreElement) {
    if (overallHarmony === null) overallScoreElement.textContent = "--";
    else countUpScore(overallScoreElement, overallHarmony, `${overallHarmony}%`);
  }
  const overallNote = document.getElementById("harmony-overall-note");
  if (overallNote) {
    overallNote.textContent = overallHarmony === null
      ? `${missingText}.`
      : `Average of ${measuredBalances.length} available zone balance score${measuredBalances.length === 1 ? "" : "s"}. ${BALANCE_SCORE_FORMULA_NOTE}`;
  }
  animateHarmonyRing(overallHarmony);

  const measuredZones = zones.filter((zone) => numberOrNull(zonePercent[zone]) !== null);
  const bands = !hasValidScan
    ? {
      tone: "unavailable",
      title: storedMode ? "Not available in this scan" : (scanResults.validationStatus === "valid" ? "Older scan format" : "No validated scan"),
      desc: scanResults.validationStatus === "valid"
        ? "This saved scan used an earlier measurement format. Run a new scan to see raw frontal measurements and repeatability."
        : "Complete a validated facial scan to see raw frontal measurements and repeatability. Values stay at Not available until a scan passes validation."
    }
    : repeatabilityLevel === "repeatable"
      ? { tone: "good", title: "Repeatable frontal captures", desc: "The first and last frontal captures of this scan produced closely matching landmarks, pose, and jaw-to-cheek ratio. This is within-session agreement, not long-term repeatability or scientific accuracy." }
      : repeatabilityLevel === "moderate"
        ? { tone: "moderate", title: "Moderately repeatable captures", desc: "The two frontal captures were similar but not closely matched. Treat the measurements as an estimate and retry with steadier lighting and head position for a cleaner comparison." }
        : repeatabilityLevel === "variable"
          ? { tone: "variable", title: "Variable frontal captures", desc: "The first and last frontal captures differed noticeably in landmarks, pose, or proportions. The measurements are shown, but a repeat scan is recommended before drawing conclusions." }
          : { tone: "unavailable", title: "Repeatability unavailable", desc: "A validated frontal scan exists, but both frontal captures were not available for comparison. Repeatability cannot be estimated from one capture." };

  if (hasValidScan && repeatability && repeatability.available !== false && Number.isFinite(agreementScore)) {
    bands.desc += ` Agreement score: ${agreementScore}% (100 divided by the severity ratio, capped at 100).`;
  }
  if (hasValidScan && repeatability && repeatability.available !== false) {
    const landmarkPercent = Number.isFinite(Number(repeatability.landmarkDeviation)) ? (Number(repeatability.landmarkDeviation) * 100).toFixed(2) : "unavailable";
    const poseDegrees = Number.isFinite(Number(repeatability.poseDeviation)) ? Number(repeatability.poseDeviation).toFixed(1) : "unavailable";
    const ratioPercent = Number.isFinite(Number(repeatability.ratioDeviation)) ? (Number(repeatability.ratioDeviation) * 100).toFixed(2) : "unavailable";
    bands.desc += ` Measured differences: landmarks ${landmarkPercent}% of face width, pose ${poseDegrees}\u00b0, jaw-to-cheek ratio ${ratioPercent}%.`;
  }

  const card = document.getElementById("consistency-card");
  if (card) card.dataset.tone = bands.tone;
  const verdictText = document.getElementById("overall-verdict-text");
  if (verdictText) verdictText.textContent = bands.title;
  const verdictDesc = document.getElementById("overall-verdict-desc");
  if (verdictDesc) verdictDesc.textContent = bands.desc;

  const retakeLink = document.getElementById("retake-scan-link");
  if (retakeLink) retakeLink.hidden = repeatabilityLevel !== "variable";

  animateRepeatabilityRing(repeatability, agreementScore);

  // Insight is derived from the same raw deviations, never invented.
  const insightElement = document.getElementById("ai-insight");
  if (insightElement) {
    let insight = "";
    if (measuredZones.length > 1) {
      const ranked = measuredZones.slice().sort((first, second) => Number(zonePercent[first]) - Number(zonePercent[second]));
      const mostLevel = ranked[0];
      const mostVariable = ranked[ranked.length - 1];
      if (mostLevel !== mostVariable) {
        insight = `Most level paired landmarks: ${zoneLabels[mostLevel]} (${Number(zonePercent[mostLevel]).toFixed(2)}% of cheek width). Largest raw deviation: ${zoneLabels[mostVariable]} (${Number(zonePercent[mostVariable]).toFixed(2)}%). Raw left-right differences only; smaller is more level in this capture.`;
      }
    }
    insightElement.textContent = insight;
    insightElement.hidden = !insight;
  }

  animateMetricBars();
}

function buildStoredReportMarkup(options = {}) {
  const routineSnapshot = options.routineSnapshot && typeof options.routineSnapshot === "object" ? options.routineSnapshot : null;
  const routineMarkup = routineSnapshot ? routineSectionHtml(routineSnapshot) : null;
  const routineSection = routineMarkup && routineMarkup.daysData.length
    ? `<section class="stored-routine-section" aria-labelledby="stored-routine-title">
        <div class="section-head"><div><h2 id="stored-routine-title" class="section-title">Saved Routine</h2><p class="section-subtitle">This is the routine snapshot stored with this scan. It is shown as saved and is not regenerated.</p></div></div>
        <div class="routine-section"><div class="routine-content-wrapper"><div id="day-tabs" class="day-tabs">${routineMarkup.tabsHtml}</div><div id="exercise-container">${routineMarkup.dayHtml}</div></div></div>
      </section>`
    : `<section class="stored-routine-section" aria-labelledby="stored-routine-title">
        <div class="section-head"><div><h2 id="stored-routine-title" class="section-title">Saved Routine</h2></div></div>
        <p id="stored-routine-empty" class="section-subtitle">No routine snapshot was saved with this scan.</p>
      </section>`;
  const zoneCards = [
    ["eyes", "Eye Level", "Vertical difference between corresponding eye landmarks, divided by cheek width."],
    ["nose", "Nose Deviation", "Horizontal offset of the nose landmark from the estimated facial midline, divided by cheek width."],
    ["mouth", "Mouth Parity", "Vertical difference between the mouth corners, divided by cheek width."],
    ["jaw", "Jaw Landmark Deviation", "Difference between the left and right jaw-edge distances to the cheek edges, divided by cheek width."],
    ["brows", "Brow Alignment", "Vertical difference between corresponding brow landmarks, divided by cheek width."],
    ["cheeks", "Cheek Landmark Deviation", "Difference between the left and right cheek-edge distances to the nose landmark, divided by cheek width."]
  ].map(([zone, name, description]) => `<article class="metric-card" data-zone="${zone}">
      <div class="metric-top"><h3 class="metric-name">${name}</h3><span class="metric-badge badge" id="badge-${zone}">Not available in this scan</span></div>
      <span class="metric-score-label">Balance Score</span>
      <div class="metric-reading"><p class="metric-value" id="val-${zone}">Not available in this scan</p><span class="metric-marker" id="marker-${zone}" aria-hidden="true"></span></div>
      <div class="metric-bar" aria-hidden="true"><span class="metric-fill is-pending" id="bar-${zone}"></span></div>
      <p class="metric-raw" id="raw-${zone}">Raw deviation: Not available in this scan</p>
      <p class="metric-desc">${description}</p>
    </article>`).join("");
  return `<div class="stored-report">
    <section class="report" aria-labelledby="report-title">
      <header class="report-header">
        <div class="report-heading">
          <p class="eyebrow">Debloat · Stored Capture Analysis</p>
          <h1 id="report-title" class="report-title">Facial Analysis Report</h1>
          <p class="report-subtitle">The stored snapshot from this scan, rendered with the same report layout. Values are not recalculated with current formulas.</p>
        </div>
        <div class="report-meta">
          <span class="meta-chip" id="report-scan-date">Scan date unavailable</span>
          <span class="meta-chip meta-quality" id="report-scan-quality" data-tone="unavailable">Not available in this scan</span>
          <span class="meta-chip" id="report-scan-version">Measurement version not available in this scan</span>
          <span class="meta-chip meta-cloud" id="stored-cloud-status" data-tone="good">Cloud saved</span>
        </div>
      </header>

      <section class="harmony-summary" aria-labelledby="harmony-title">
        <div class="section-head">
          <div>
            <h2 id="harmony-title" class="section-title">Harmony Summary</h2>
            <p class="section-subtitle">Balance scores are derived transparently from the same raw landmark deviations in this stored snapshot: balance score = 100 − (raw deviation % × 10), clamped to 0–100. Higher means paired landmarks were more level in this capture. These are not attractiveness or medical ratings.</p>
          </div>
        </div>
        <div class="harmony-grid">
          <article class="harmony-card harmony-overall-card">
            <div class="harmony-ring" role="img" aria-label="Overall Facial Harmony Score">
              <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
                <defs>
                  <linearGradient id="harmony-ring-gradient" x1="12" y1="12" x2="108" y2="108" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#00e5ff"></stop>
                    <stop offset="100%" stop-color="#b829ff"></stop>
                  </linearGradient>
                </defs>
                <circle class="harmony-ring-track" cx="60" cy="60" r="52"></circle>
                <circle id="harmony-overall-ring" class="harmony-ring-progress" cx="60" cy="60" r="52"></circle>
              </svg>
              <div class="harmony-ring-center">
                <span id="harmony-overall-score" class="harmony-ring-value">--</span>
                <span class="harmony-ring-caption">Facial Harmony Score</span>
              </div>
            </div>
            <p class="harmony-card-note" id="harmony-overall-note">Not available in this scan.</p>
          </article>
          <div class="harmony-cards">
            <article class="harmony-card">
              <span class="harmony-label">Face Shape</span>
              <strong id="ui-face-shape" class="harmony-value">Not available in this scan</strong>
              <span id="harmony-face-shape-note" class="harmony-card-note">Not available in this scan.</span>
            </article>
            <article class="harmony-card">
              <span class="harmony-label">Jawline Score</span>
              <div class="harmony-reading"><strong id="ui-jawline-score" class="harmony-value harmony-value-cyan">Not available in this scan</strong><span class="metric-marker" id="marker-jawline" aria-hidden="true"></span></div>
              <span id="harmony-jawline-note" class="harmony-card-note">Not available in this scan.</span>
            </article>
            <article class="harmony-card">
              <span class="harmony-label">Asymmetry Score</span>
              <div class="harmony-reading"><strong id="ui-asymmetry-score" class="harmony-value harmony-value-purple">Not available in this scan</strong><span class="metric-marker" id="marker-asymmetry" aria-hidden="true"></span></div>
              <span id="harmony-asymmetry-note" class="harmony-card-note">Not available in this scan.</span>
            </article>
            <p class="harmony-raw-note">Raw jaw-to-cheek ratio: <strong id="ui-jawline">Not available in this scan</strong></p>
          </div>
        </div>
      </section>

      <section class="consistency-card" id="consistency-card" data-tone="unavailable" aria-labelledby="overall-verdict-text">
        <div class="consistency-ring" role="img" aria-label="Frontal capture repeatability indicator">
          <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
            <defs>
              <linearGradient id="ring-gradient" x1="12" y1="12" x2="108" y2="108" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#00e5ff"></stop>
                <stop offset="100%" stop-color="#b829ff"></stop>
              </linearGradient>
            </defs>
            <circle class="ring-track" cx="60" cy="60" r="52"></circle>
            <circle id="overall-ring" class="ring-progress" cx="60" cy="60" r="52"></circle>
          </svg>
          <div class="ring-center">
            <span id="overall-score-val" class="ring-value">--</span>
            <span id="overall-level" class="ring-level">Not available</span>
            <span class="ring-caption">repeatability score</span>
          </div>
        </div>
        <div class="consistency-copy">
          <p class="consistency-eyebrow">Frontal capture repeatability</p>
          <h2 id="overall-verdict-text" class="consistency-title">Not available in this scan</h2>
          <p id="overall-verdict-desc" class="consistency-desc">This stored snapshot does not include usable frontal capture repeatability data.</p>
          <p class="consistency-note">Compares landmark positions, head pose, and the jaw-to-cheek ratio between the first and last frontal captures of this same scan. It is within-session agreement, not long-term repeatability or scientific accuracy, and it is not a beauty or medical score.</p>
          <a id="retake-scan-link" class="retake-scan" href="scan.html" hidden>Retake Scan for Higher Accuracy</a>
        </div>
      </section>

      <section class="metrics-section" aria-labelledby="metrics-title">
        <div class="section-head">
          <div>
            <h2 id="metrics-title" class="section-title">Facial metrics</h2>
            <p class="section-subtitle">Each card shows a Balance Score derived from the stored raw left-right landmark deviation, with the raw deviation shown beneath. Balance score = 100 − (raw deviation % × 10), clamped to 0–100. Smaller raw deviation means paired landmarks were more level in this capture. These are not attractiveness or medical scores.</p>
          </div>
          <p id="ai-insight" class="section-insight" hidden></p>
        </div>
        <div class="metrics-grid">${zoneCards}</div>
      </section>

      <details class="glossary" open>
        <summary class="glossary-summary"><span>Understanding these measurements</span><span class="glossary-hint">Definitions</span></summary>
        <div class="glossary-grid">
          <div class="glossary-card"><span class="glossary-term">Eye Level</span><p>Vertical difference between corresponding eye landmarks.</p></div>
          <div class="glossary-card"><span class="glossary-term">Nose Deviation</span><p>Horizontal offset of the nose landmark from the estimated facial midline.</p></div>
          <div class="glossary-card"><span class="glossary-term">Mouth Parity</span><p>Vertical difference between the mouth corners.</p></div>
          <div class="glossary-card"><span class="glossary-term">Jaw Landmark Deviation</span><p>Difference between the left and right jaw-edge distances to the cheek edges.</p></div>
          <div class="glossary-card"><span class="glossary-term">Brow Alignment</span><p>Vertical difference between corresponding brow landmarks.</p></div>
          <div class="glossary-card"><span class="glossary-term">Cheek Landmark Deviation</span><p>Difference between the left and right cheek-edge distances to the nose landmark.</p></div>
        </div>
        <p class="glossary-note">All values in this stored snapshot are raw geometric landmark differences expressed as a percentage of cheek width. Balance Scores are a transparent presentation of those same deviations, not attractiveness, beauty, facial-symmetry, or medical scores.</p>
      </details>
    </section>
    ${routineSection}
  </div>`;
}

function renderStoredReport(options = {}) {
  const container = options.root || document.getElementById("detail-body");
  if (!container) return false;
  const snapshot = options.snapshot && typeof options.snapshot === "object" ? options.snapshot : {};
  const routineSnapshot = options.routineSnapshot && typeof options.routineSnapshot === "object"
    ? options.routineSnapshot
    : null;
  container.innerHTML = buildStoredReportMarkup({ routineSnapshot });
  renderAnalysisScorecard(null, { mode: "stored", scanResults: snapshot, meta: options.meta || {} });
  if (routineSnapshot && routineDays(routineSnapshot).length) {
    bindRoutineInteractions(routineSnapshot, container);
  }
  return true;
}

window.DebloatReport = {
  buildStoredReportMarkup,
  renderStoredReport,
  renderAnalysisScorecard,
  renderRoutine,
  balanceScoreFromDeviation,
  balanceBadgeLabel,
  balanceBadgeClass,
  repeatabilityAgreementScore,
  normalizeRepeatabilityLevel,
  EXPECTED_MEASUREMENT_VERSION
};

async function generateRoutine() {
  const loading = document.getElementById("routine-loading");
  const content = document.getElementById("routine-content");
  const errorPanel = document.getElementById("routine-error");
  const errorMessage = document.getElementById("routine-error-message");
  if (!loading || !content || !errorPanel) return;

  loading.hidden = false;
  content.hidden = true;
  errorPanel.hidden = true;

  try {
    const userProfile = JSON.parse(localStorage.getItem("userProfile") || "{}");
    const scanResults = JSON.parse(localStorage.getItem("scanResults") || "{}");
    const primaryGoal = userProfile.primaryGoal || userProfile.mainGoal || "Overall wellness";
    const engine = getExerciseEngine();
    const exerciseLibrary = engine?.EXERCISE_LIBRARY || [];
    const history = JSON.parse(localStorage.getItem("debloatExerciseHistory") || "{}");
    const contract = window.DebloatAIContract;
    if (!contract?.generateRoutine) throw new Error("The routine service is unavailable on this page.");
    const eligibleLibrary = engine?.getEligibleLibrary ? engine.getEligibleLibrary() : exerciseLibrary;
    const allowedIds = engine?.getGenerationEligibleIds ? engine.getGenerationEligibleIds() : eligibleLibrary.map((exercise) => exercise.id);
    const result = await contract.generateRoutine({
      profile: userProfile,
      history,
      scan: scanResults,
      library: eligibleLibrary,
      allowedIds,
      expectedMeasurementVersion: EXPECTED_MEASUREMENT_VERSION
    });
    if (!result?.ok) throw new Error(`Routine request failed: ${result?.error || "unknown"}`);
    const candidate = result.candidate;
    const routine = engine?.sanitizeRoutine ? engine.sanitizeRoutine(candidate, userProfile, history) : null;
    if (!routine) throw new Error("AI returned no approved exercises.");
    routine.durationDays = routine.days.length;
    routine.totalDuration = `${routine.days.length}-Day Program`;
    console.log("AI Data Received:", routine);
    renderRoutine(routine);
    renderAnalysisScorecard();
  } catch (error) {
    console.error("[Routine] Failed to generate AI routine:", error);
    const userProfile = JSON.parse(localStorage.getItem("userProfile") || "{}");
    const primaryGoal = userProfile.primaryGoal || userProfile.mainGoal || "Overall wellness";
    const engine = getExerciseEngine();
    const history = JSON.parse(localStorage.getItem("debloatExerciseHistory") || "{}");
    const previewRoutine = engine?.buildFallbackRoutine ? engine.buildFallbackRoutine(userProfile, history) : null;
    if (previewRoutine) {
      previewRoutine.summary = `A gentle routine curated for your ${primaryGoal} goal using approved exercises.`;
      renderRoutine(previewRoutine);
      renderAnalysisScorecard();
    } else {
      if (errorPanel) errorPanel.hidden = false;
      if (errorMessage) errorMessage.textContent = "We could not build a routine on this device. Please reload and try again.";
    }
  } finally {
    loading.hidden = true;
    content.hidden = false;
  }
}

function initResults() {
  // The results page has its own inline routine renderer, so cloud status must
  // be wired independently of the legacy routine-loading elements below.
  if (document.getElementById("cloud-save-status")) {
    renderCloudSaveStatus();
    renderRoutineSaveStatus();
    document.getElementById("retry-cloud-save")?.addEventListener("click", retryCloudSave);
    document.getElementById("retry-routine-save")?.addEventListener("click", retryRoutineSave);
    initCloudStatus().catch((error) => console.warn("[Results] Cloud sync check failed.", error));
  }
  const loading = document.getElementById("routine-loading");
  const content = document.getElementById("routine-content");
  if (!loading || !content) return;
  loading.hidden = false;
  content.hidden = true;
  document.getElementById("retry-routine")?.addEventListener("click", generateRoutine);
  generateRoutine().catch((error) => console.error("[Routine] Unexpected generation error:", error)).finally(() => {
    loading.hidden = true;
    content.hidden = false;
  });
}

async function enforceScanAuthentication() {
  const bridge = window.DebloatSupabase;
  // When Supabase is not configured (or its client could not load), the
  // local-only scanner still works so development is not blocked. Once ready,
  // a real session is required.
  if (!bridge?.isReady?.()) return true;
  const session = await bridge.getSession();
  if (session?.user) return true;
  window.location.replace("account.html?next=scan.html&reason=auth");
  return false;
}

function hasLocalPriorScanMarker() {
  // A prior local scan record, a queued cloud save, or an explicit completion
  // marker all identify a returning scanner on this device. The survey handoff
  // flag ("debloatScanPending") is deliberately excluded because every
  // first-time user gets it before their first scan.
  try {
    const rawResults = localStorage.getItem("scanResults");
    if (rawResults) {
      const results = JSON.parse(rawResults);
      if (results && typeof results === "object" && (
        results.scanId || results.timestamp || results.validationStatus
        || results.measurementVersion || Number(results.acceptedFrameCount) > 0
      )) return true;
    }
  } catch (error) { /* ignore malformed local data */ }
  try {
    const rawPending = localStorage.getItem("debloatPendingScanSaves");
    if (rawPending) {
      const pending = JSON.parse(rawPending);
      if (Array.isArray(pending) && pending.length) return true;
      if (pending && typeof pending === "object" && Object.keys(pending).length) return true;
    }
  } catch (error) { /* ignore malformed queue data */ }
  try {
    if (localStorage.getItem(SCAN_COMPLETED_MARKER_KEY) === "1") return true;
  } catch (error) { /* ignore storage errors */ }
  try {
    if (sessionStorage.getItem(SCAN_COMPLETED_MARKER_KEY) === "1") return true;
  } catch (error) { /* ignore storage errors */ }
  return false;
}

function applyQuickScanAvailability() {
  const show = Boolean(returningScanUser);
  for (const id of ["scan-quick-actions", "prep-quick-controls"]) {
    const container = document.getElementById(id);
    if (container) container.hidden = !show;
  }
  syncVoicePreferenceControls();
}

async function detectReturningScanUser() {
  let authenticated = false;
  const bridge = window.DebloatSupabase;
  if (bridge?.isReady?.()) {
    try {
      const session = await bridge.getSession();
      authenticated = Boolean(session?.user);
    } catch (error) {
      console.warn("[Scan] Could not read the account session.", error);
    }
  }
  returningScanUser = authenticated || hasLocalPriorScanMarker();
  applyQuickScanAvailability();
  return returningScanUser;
}

async function initScan() {
  // Only the scan page owns the scan flow. Without this guard the auth check
  // below ran on every page that loads app.js, so a signed-out visitor opening
  // the homepage was redirected to account.html before they could read it.
  if (!document.getElementById("complete-scan")) return;
  if (!(await enforceScanAuthentication())) return;
  initGuidedScanControls();
  try {
    await detectReturningScanUser();
  } catch (error) {
    console.warn("[Scan] Could not check returning-user status.", error);
    returningScanUser = hasLocalPriorScanMarker();
    applyQuickScanAvailability();
  }
  syncVoicePreferenceControls();
  promptCloudConsentIfSignedIn();
  const bridge = window.DebloatSupabase;
  if (bridge?.isReady?.() && typeof bridge.onAuthStateChange === "function") {
    try {
      bridge.onAuthStateChange((event, session) => {
        if (session?.user) {
          returningScanUser = true;
          applyQuickScanAvailability();
          promptCloudConsentIfSignedIn();
        }
      });
    } catch (error) {
      console.warn("[Scan] Could not watch account state.", error);
    }
  }
  const completeButton = document.getElementById("complete-scan");
  const loading = document.getElementById("scan-complete-loading");
  const status = document.getElementById("scan-status");
  if (!completeButton) return;

  let existingValid = false;
  try {
    const existing = JSON.parse(localStorage.getItem("scanResults") || "null");
    if (existing?.validationStatus === "valid" && Number(existing.acceptedFrameCount) > 0) {
      existingValid = true;
      completeButton.disabled = false;
      if (status) status.textContent = "A validated scan is already saved. You can review it or run a new scan.";
    }
  } catch (error) {
    console.warn("[GuidedScan] Could not read an existing scan.", error);
  }

  // If the user just finished the survey, lead them straight into preparation.
  try {
    const pending = localStorage.getItem("debloatScanPending") === "1";
    if (pending) localStorage.removeItem("debloatScanPending");
    if (pending || !existingValid) {
      const startButton = document.getElementById("start-camera-btn");
      if (startButton) startButton.textContent = "Start Face Scan \u2192";
      // The preparation screen is the first thing a new user sees. The in-page
      // button remains available for retry/resume once the overlay closes.
      openPrepIntro();
    }
    if (status && pending && !existingValid) {
      status.textContent = "Your survey answers are saved. The preparation screen is ready.";
    }
  } catch (error) {
    console.warn("[GuidedScan] Could not read the survey handoff flag.", error);
  }

  completeButton.addEventListener("click", () => {
    if (completeButton.disabled) return;
    let scanResults = null;
    try { scanResults = JSON.parse(localStorage.getItem("scanResults") || "null"); } catch { scanResults = null; }
    if (!scanResults || scanResults.validationStatus !== "valid" || !scanResults.acceptedFrameCount) {
      if (status) status.textContent = "Your scan is not ready yet. Please complete the guided scan again.";
      completeButton.disabled = true;
      return;
    }
    completeButton.disabled = true;
    completeButton.hidden = true;
    if (loading) {
      loading.textContent = "Analysis complete. Generating your plan...";
      loading.hidden = false;
    }
    window.setTimeout(() => { window.location.href = "results.html"; }, 1200);
  });
}

let homeAuthBound = false;

function initAuth() {
  // Homepage-only wiring. app.js is shared with the scan, survey and results
  // pages, which do not own the homepage controls.
  if (!document.body || !document.body.classList.contains("home-page")) return;
  // The homepage starts the real flow. Authentication is required after the
  // survey, where the answers can be preserved while the account is created.
  const startButton = document.getElementById("start-analysis");
  if (startButton) {
    startButton.addEventListener("click", () => {
      window.location.href = "survey.html";
    });
  }
  document.getElementById("google-signin")?.addEventListener("click", handleGoogleLogin);
  initHomeNavigation();
  reflectHomeSession();
}

/**
 * The homepage is public. Session restoration only changes the labels offered
 * to a returning user; it never blocks or redirects the page.
 */
async function reflectHomeSession() {
  const signInLink = document.getElementById("home-signin-link");
  const googleButton = document.getElementById("google-signin");
  if (!signInLink && !googleButton) return;

  const bridge = window.DebloatSupabase;
  if (!bridge?.isReady?.()) return;
  let session = null;
  try {
    session = await bridge.getSession();
  } catch (error) {
    session = null;
  }
  applyHomeSessionState(session?.user || null);
  if (session?.user) promptCloudConsentIfSignedIn();

  if (!homeAuthBound && typeof bridge.onAuthStateChange === "function") {
    homeAuthBound = true;
    bridge.onAuthStateChange((event, nextSession) => {
      applyHomeSessionState(nextSession?.user || null);
      if (nextSession?.user) promptCloudConsentIfSignedIn();
    });
  }
}

function applyHomeSessionState(user) {
  const signInLink = document.getElementById("home-signin-link");
  const mobileAccountLink = document.getElementById("home-mobile-account");
  const mobileAuthLink = document.getElementById("home-mobile-auth");
  const googleButton = document.getElementById("google-signin");
  const dashboardLink = document.getElementById("home-dashboard-link");
  if (user) {
    if (signInLink) {
      signInLink.textContent = "Account dashboard";
      signInLink.href = "account.html";
    }
    if (mobileAccountLink) mobileAccountLink.hidden = false;
    if (mobileAuthLink) mobileAuthLink.textContent = "Account dashboard";
    if (googleButton) googleButton.hidden = true;
    if (dashboardLink) dashboardLink.hidden = false;
  } else {
    if (signInLink) {
      signInLink.textContent = "Sign in";
      signInLink.href = "account.html";
    }
    if (mobileAuthLink) mobileAuthLink.textContent = "Sign in";
    if (googleButton) googleButton.hidden = false;
    if (dashboardLink) dashboardLink.hidden = true;
  }
}

/**
 * Mobile disclosure menu. Keyboard accessible, closes on navigation, outside
 * click, Escape and viewport resize. It never traps focus because it is a
 * disclosure, not a modal.
 */
function initHomeNavigation() {
  const button = document.getElementById("home-menu-button");
  const menu = document.getElementById("home-mobile-menu");
  if (!button || !menu) return;

  const setOpen = (open) => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
    button.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  };

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(menu.hidden);
  });

  menu.addEventListener("click", (event) => {
    if (event.target.closest("a")) setOpen(false);
  });

  document.addEventListener("click", (event) => {
    if (menu.hidden) return;
    if (menu.contains(event.target) || button.contains(event.target)) return;
    setOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || menu.hidden) return;
    setOpen(false);
    button.focus();
  });

  window.addEventListener("resize", () => {
    if (!menu.hidden && window.innerWidth > 860) setOpen(false);
  });

  setOpen(false);
}

let innerAuthBound = false;

/**
 * Inner pages (scan, survey, results, account) reuse the same disclosure menu
 * markup and behaviour as the homepage. Session state only updates the account
 * and sign-in links; it never triggers consent prompts or redirects here.
 */
function initInnerNavigation() {
  const classes = document.body?.classList;
  if (!classes) return;
  const innerPage = classes.contains("scan-page")
    || classes.contains("survey-page")
    || classes.contains("results-page")
    || classes.contains("account-page");
  if (!innerPage) return;
  if (!document.getElementById("home-menu-button") || !document.getElementById("home-mobile-menu")) return;
  initHomeNavigation();
  reflectInnerSession();
}

async function reflectInnerSession() {
  const bridge = window.DebloatSupabase;
  if (!bridge?.isReady?.()) return;
  let session = null;
  try {
    session = await bridge.getSession();
  } catch (error) {
    session = null;
  }
  applyHomeSessionState(session?.user || null);
  if (!innerAuthBound && typeof bridge.onAuthStateChange === "function") {
    innerAuthBound = true;
    bridge.onAuthStateChange((event, nextSession) => {
      applyHomeSessionState(nextSession?.user || null);
    });
  }
}

async function handleGoogleLogin() {
  const button = document.getElementById("google-signin");
  const status = document.getElementById("home-auth-status");
  const bridge = window.DebloatSupabase;
  const client = bridge?.getClient?.();
  const showStatus = (text) => {
    if (!status) return;
    status.textContent = text;
    status.hidden = !text;
  };
  if (!bridge?.isReady?.() || !client) {
    showStatus("Google sign-in is not available right now. Please try again later.");
    return;
  }
  if (button) button.disabled = true;
  showStatus("");
  try {
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: new URL("account.html", window.location.href).href }
    });
    if (error) throw error;
    // The browser navigates to Google on success; keep the button disabled to
    // prevent a duplicate redirect from a double click.
  } catch (error) {
    console.error("Google login failed:", error?.message || error);
    if (button) button.disabled = false;
    showStatus("Failed to connect to Google. Please try again.");
  }
}

/* ------------------------------------------------------------------ */
/* Guided multi-pose capture                                          */
/* ------------------------------------------------------------------ */

const GUIDED_SCAN_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm";
const GUIDED_SCAN_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const GUIDED_SCAN_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

let guidedScanRuntime = null;

const PREPARE_SECONDS = 15;
const FACE_VERIFY_TIMEOUT_MS = 12000;
const BLUR_SHARPNESS_MIN = 2.5;
const VOICE_CONFIRMATION = "Voice guidance is ready. Let's get you positioned.";

let voiceCoach = null;
let voiceReady = false;
let voiceInitializing = null;
let prepRuntime = null;
let scanStartInProgress = false;

/*
 * Returning-user Quick Scan state. `quickScanMode` skips the spoken briefing and
 * preparation countdown for the current run, while `voiceMutedForRun` silences
 * the voice coach (including completion lines) without changing any capture or
 * measurement logic. First-time users keep the full guided flow by default.
 */
const VOICE_PREFERENCE_KEY = "debloatDisableVoiceGuidance";
const SCAN_COMPLETED_MARKER_KEY = "debloatScanCompleted";
let returningScanUser = false;
let quickScanMode = false;
let voiceMutedForRun = false;

const guidedScanModule = () => window.DebloatGuidedScan || null;
const voiceCoachModule = () => window.DebloatVoiceCoach || null;

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/*
 * Thin adapter around the browser Web Speech API. Keeping it here means the
 * queue logic in voice-coach.mjs stays pure and testable, while this file owns
 * the SpeechSynthesisUtterance plumbing.
 */
function createBrowserSpeechAdapter() {
  const synth = typeof window !== "undefined" ? window.speechSynthesis : null;
  const Utterance = typeof window !== "undefined" ? window.SpeechSynthesisUtterance : null;
  const supported = Boolean(synth && typeof Utterance === "function");
  // Keep a reference to the active utterance. Some browsers can garbage-collect
  // queued utterances, which drops speech events.
  let currentUtterance = null;
  return {
    supported,
    getVoices: () => {
      if (!supported) return [];
      try {
        return synth.getVoices() || [];
      } catch (error) {
        console.warn("[Voice] getVoices failed", error);
        return [];
      }
    },
    isPaused: () => Boolean(supported && synth.paused),
    resume: () => {
      if (!supported) return;
      try { synth.resume(); } catch (error) { console.warn("[Voice] resume failed", error); }
    },
    speak: ({ text, rate, pitch, voice, onstart, onend, onerror }) => {
      if (!supported) {
        onerror?.(new Error("unsupported"));
        return;
      }
      try {
        // A paused engine (background tab, previous interruption) accepts speak()
        // but never plays it. Resume before every request.
        if (synth.paused) synth.resume();
        const utterance = new Utterance(text);
        utterance.rate = rate;
        utterance.pitch = pitch;
        utterance.lang = voice?.lang || "en-US";
        if (voice) utterance.voice = voice;
        utterance.onstart = () => onstart?.();
        utterance.onend = () => {
          currentUtterance = null;
          onend?.();
        };
        utterance.onerror = (event) => {
          currentUtterance = null;
          onerror?.(event?.error || event);
        };
        currentUtterance = utterance;
        synth.speak(utterance);
      } catch (error) {
        currentUtterance = null;
        onerror?.(error);
      }
    },
    cancel: () => {
      if (!supported) return;
      currentUtterance = null;
      try { synth.cancel(); } catch (error) { console.warn("[Voice] cancel failed", error); }
    },
    addVoicesChangedListener: (callback) => {
      if (!supported) return () => {};
      if (typeof synth.addEventListener === "function") {
        const handler = () => callback();
        synth.addEventListener("voiceschanged", handler);
        return () => synth.removeEventListener("voiceschanged", handler);
      }
      // Older implementations only expose the onvoiceschanged property.
      const previous = synth.onvoiceschanged;
      synth.onvoiceschanged = () => {
        try { previous?.(); } catch (error) { /* ignore */ }
        callback();
      };
      return () => {
        if (synth.onvoiceschanged) synth.onvoiceschanged = previous || null;
      };
    }
  };
}

function voiceSupportSnapshot() {
  const hasSynth = typeof window !== "undefined" && Boolean(window.speechSynthesis);
  const hasUtterance = typeof window !== "undefined" && typeof window.SpeechSynthesisUtterance === "function";
  let voices = [];
  try {
    voices = hasSynth ? window.speechSynthesis.getVoices() || [] : [];
  } catch (error) {
    console.warn("[Voice] Diagnostic getVoices failed", error);
  }
  return {
    speechSynthesis: hasSynth,
    speechSynthesisUtterance: hasUtterance,
    paused: hasSynth ? Boolean(window.speechSynthesis.paused) : null,
    voiceCount: voices.length,
    voices: voices.slice(0, 8).map((voice) => ({
      name: voice.name,
      lang: voice.lang,
      default: Boolean(voice.default),
      localService: Boolean(voice.localService)
    }))
  };
}

function getVoiceCoach() {
  if (voiceCoach) return voiceCoach;
  const module = voiceCoachModule();
  if (!module) return null;
  voiceCoach = module.createVoiceCoach({
    speech: createBrowserSpeechAdapter(),
    rate: 0.97,
    pitch: 1
  });
  return voiceCoach;
}

function setVoiceStatus(text, tone = "on") {
  const element = document.getElementById("voice-status");
  if (!element) return;
  if (element.textContent !== text) element.textContent = text;
  element.classList.toggle("is-on", tone === "on");
  element.classList.toggle("is-off", tone === "off");
  element.classList.toggle("is-pending", tone === "pending");
}

function setPrepVoiceStatus(text, tone = "on") {
  const element = document.getElementById("prep-voice-status");
  if (!element) return;
  if (element.textContent !== text) element.textContent = text;
  element.classList.toggle("is-on", tone === "on");
  element.classList.toggle("is-off", tone === "off");
  element.classList.toggle("is-pending", tone === "pending");
}

function setVoiceRetryEnabled(enabled) {
  for (const id of ["voice-retry", "prep-voice-retry"]) {
    const button = document.getElementById(id);
    if (button) button.disabled = !enabled;
  }
}

function hideVoiceErrorBoxes() {
  const box = document.getElementById("voice-error");
  if (box) box.hidden = true;
  const prepBox = document.getElementById("prep-voice-error");
  if (prepBox) prepBox.hidden = true;
}

function voicePreferenceDisabled() {
  try {
    return localStorage.getItem(VOICE_PREFERENCE_KEY) === "1";
  } catch (error) {
    return false;
  }
}

function voiceGuidanceMuted() {
  return Boolean(voiceMutedForRun || quickScanMode || voicePreferenceDisabled());
}

function syncVoicePreferenceControls() {
  const checkbox = document.getElementById("prep-disable-voice");
  if (checkbox) checkbox.checked = voicePreferenceDisabled();
}

function setVoicePreferenceDisabled(disabled) {
  try {
    if (disabled) localStorage.setItem(VOICE_PREFERENCE_KEY, "1");
    else localStorage.removeItem(VOICE_PREFERENCE_KEY);
  } catch (error) {
    console.warn("[Voice] Could not save the voice preference.", error);
  }
  syncVoicePreferenceControls();
}

function cancelBrowserSpeech() {
  try {
    window.speechSynthesis?.cancel();
  } catch (error) {
    console.warn("[Voice] Could not cancel browser speech.", error);
  }
}

function stopVoiceGuidance() {
  voiceMutedForRun = true;
  voiceReady = false;
  try {
    getVoiceCoach()?.stop();
  } catch (error) {
    console.warn("[Voice] Could not stop the voice coach.", error);
  }
  cancelBrowserSpeech();
  hideVoiceErrorBoxes();
  setVoiceStatus("Voice stopped", "off");
  setPrepVoiceStatus("Voice stopped", "off");
  setVoiceRetryEnabled(true);
}

/*
 * Voice availability is reported honestly. "Voice guidance ON" is only shown
 * after a real utterance has started and completed, never merely because
 * speak() was called.
 */
function showVoiceError(message) {
  const box = document.getElementById("voice-error");
  const text = document.getElementById("voice-error-text");
  if (text && message) text.textContent = message;
  if (box) box.hidden = false;
  const prepBox = document.getElementById("prep-voice-error");
  const prepText = document.getElementById("prep-voice-error-text");
  if (prepText && message) prepText.textContent = message;
  if (prepBox) prepBox.hidden = false;
  setVoiceStatus("Voice unavailable", "off");
  setPrepVoiceStatus("Voice unavailable", "off");
  setVoiceRetryEnabled(true);
}

function hideVoiceError() {
  hideVoiceErrorBoxes();
  setVoiceStatus("Voice guidance ON", "on");
  setPrepVoiceStatus("Voice guidance ON", "on");
  setVoiceRetryEnabled(true);
}

function voiceFailureMessage(result) {
  const reason = result?.reason || "playback-failed";
  if (reason === "unsupported") {
    return "This browser does not expose the Web Speech API, so spoken guidance is unavailable. Every instruction is shown on screen.";
  }
  if (reason === "stopped") {
    return "Voice guidance was paused before it could start. Tap Retry voice guidance.";
  }
  if (reason === "start-timeout") {
    return "The browser accepted the speech request but never started playback. Check the device volume and audio output, then retry.";
  }
  if (reason === "completion-timeout") {
    return "Speech started but did not finish. Tap Retry voice guidance.";
  }
  if (reason && reason !== "playback-failed") {
    return `The browser reported a speech error (${reason}). Every instruction is shown on screen, and you can retry voice.`;
  }
  return "Voice guidance could not start. Check the device volume and audio output, then retry \u2014 or follow the on-screen instructions.";
}

async function ensureVoiceReady() {
  if (voiceGuidanceMuted()) {
    voiceReady = false;
    hideVoiceErrorBoxes();
    const label = voiceMutedForRun || quickScanMode ? "Voice stopped" : "Voice guidance off";
    setVoiceStatus(label, "off");
    setPrepVoiceStatus(label, "off");
    setVoiceRetryEnabled(true);
    return false;
  }
  const coach = getVoiceCoach();
  if (!coach) {
    showVoiceError("The voice coach script did not load. Reload the page, or tap Retry voice guidance. Every instruction is still shown on screen.");
    return false;
  }
  if (voiceReady) return true;
  if (voiceInitializing) return voiceInitializing;
  setVoiceStatus("Starting voice\u2026", "pending");
  setPrepVoiceStatus("Starting voice\u2026", "pending");
  setVoiceRetryEnabled(false);
  voiceInitializing = (async () => {
    const result = await coach.initialize(VOICE_CONFIRMATION);
    if (voiceGuidanceMuted()) {
      voiceReady = false;
      hideVoiceErrorBoxes();
      setVoiceStatus("Voice stopped", "off");
      setPrepVoiceStatus("Voice stopped", "off");
      return false;
    }
    voiceReady = Boolean(result.ok);
    if (voiceReady) {
      hideVoiceError();
    } else {
      showVoiceError(voiceFailureMessage(result));
      console.warn("[Voice] Initialization failed", result);
    }
    return voiceReady;
  })().finally(() => {
    voiceInitializing = null;
    setVoiceRetryEnabled(true);
  });
  return voiceInitializing;
}

async function voiceDiagnostics({ speak = false } = {}) {
  const coach = getVoiceCoach();
  const support = voiceSupportSnapshot();
  if (!coach) {
    return {
      moduleLoaded: false,
      support,
      hint: "window.DebloatVoiceCoach is missing. Check the console for a script error in voice-coach.js."
    };
  }
  const test = speak
    ? await coach.testPlayback("Welcome to Debloat. Your voice guidance is working.")
    : null;
  return {
    moduleLoaded: true,
    support,
    state: typeof coach.getDiagnostics === "function" ? coach.getDiagnostics() : coach.getState(),
    test
  };
}

function initVoiceDiagnostics() {
  let enabled = false;
  try {
    const params = new URLSearchParams(window.location.search);
    enabled = params.get("voiceDebug") === "1"
      || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
  } catch (error) {
    enabled = false;
  }
  if (!enabled) return;
  window.DebloatVoiceDiagnostics = voiceDiagnostics;
  console.info("[Voice] Diagnostics ready. Run DebloatVoiceDiagnostics({ speak: true })");
}

/* ------------------------------------------------------------------ */
/* Development measurement diagnostics (local only)                    */
/* ------------------------------------------------------------------ */

const MEASUREMENT_DIAGNOSTIC_KEY = "debloatMeasurementDiagnostics";
const MEASUREMENT_DIAGNOSTIC_LIMIT = 20;

function measurementDiagnosticsEnabled() {
  let enabled = false;
  try {
    const params = new URLSearchParams(window.location.search);
    enabled = params.get("measureDebug") === "1"
      || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
  } catch (error) {
    enabled = false;
  }
  return enabled;
}

function readMeasurementDiagnostics() {
  try {
    const stored = JSON.parse(localStorage.getItem(MEASUREMENT_DIAGNOSTIC_KEY) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch (error) {
    return [];
  }
}

function recordMeasurementDiagnostic(report) {
  if (!measurementDiagnosticsEnabled() || !report) return;
  const all = readMeasurementDiagnostics();
  all.push(report);
  while (all.length > MEASUREMENT_DIAGNOSTIC_LIMIT) all.shift();
  try {
    localStorage.setItem(MEASUREMENT_DIAGNOSTIC_KEY, JSON.stringify(all));
  } catch (error) {
    console.warn("[Measure] Could not store the local diagnostic report.", error);
  }
}

function downloadMeasurementDiagnostics() {
  const scans = readMeasurementDiagnostics();
  const report = {
    kind: "debloat-measurement-diagnostics-export",
    exportedAt: new Date().toISOString(),
    containsImages: false,
    containsRawLandmarks: false,
    protocol: "Five scans, same camera, lighting, distance, head position, and neutral expression.",
    scans
  };
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `debloat-measure-diagnostics-${Date.now()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return report;
}

function initMeasurementDiagnostics() {
  if (!measurementDiagnosticsEnabled()) return;
  const guided = guidedScanModule();
  window.DebloatMeasurementDiagnostics = {
    all: readMeasurementDiagnostics,
    latest: () => readMeasurementDiagnostics().slice(-1)[0] || null,
    compare: (scans) => guided?.compareScanSessions
      ? guided.compareScanSessions(scans || readMeasurementDiagnostics())
      : null,
    export: downloadMeasurementDiagnostics,
    download: downloadMeasurementDiagnostics,
    clear: () => {
      localStorage.removeItem(MEASUREMENT_DIAGNOSTIC_KEY);
      return true;
    }
  };
  console.info("[Measure] Diagnostics ready. Run DebloatMeasurementDiagnostics.export() to download a sanitized report.");
}

/* ------------------------------------------------------------------ */
/* Account scan persistence and results save status                    */
/* ------------------------------------------------------------------ */

function cloudConfigured() {
  return Boolean(window.DebloatSupabase?.isReady?.());
}

function cloudConsentModule() {
  return window.DebloatCloudConsent || null;
}

function readLocalJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (error) { return null; }
}

function readScanResults() {
  return readLocalJson("scanResults");
}

function writeScanResults(scan) {
  try { localStorage.setItem("scanResults", JSON.stringify(scan)); } catch (error) {
    console.warn("[CloudSave] Could not update the local scan record.", error);
  }
}

function notifyScanSaved(clientScanId, remoteId) {
  try {
    if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
      window.dispatchEvent(new CustomEvent("debloat:scan-saved", {
        detail: { clientScanId: clientScanId || null, remoteId: remoteId || null }
      }));
    }
  } catch (error) { /* dashboard refresh event is best-effort */ }
}

function promptCloudConsentIfSignedIn() {
  const bridge = window.DebloatSupabase;
  const api = cloudConsentModule();
  if (!bridge?.isReady?.() || !api?.maybePrompt) return Promise.resolve(null);
  return bridge.getSession().then((session) => {
    if (!session?.user) return null;
    return api.maybePrompt({ client: bridge.getClient(), user: session.user });
  }).catch((error) => {
    console.warn("[CloudConsent] Could not check cloud-storage consent.", error);
    return null;
  });
}

function renderCloudSaveStatus() {
  const chip = document.getElementById("cloud-save-status");
  if (!chip) return;
  const retry = document.getElementById("retry-cloud-save");
  const results = readScanResults();
  const status = results?.cloudSave?.status || null;
  let tone = "unavailable";
  let text = "Saved locally — cloud storage not enabled";
  let showRetry = false;

  if (!results?.scanId) {
    text = "No completed scan to save yet";
  } else if (!cloudConfigured()) {
    text = "Saved locally — cloud storage not enabled";
  } else if (status === "saved") {
    tone = "good";
    text = "Cloud saved";
  } else if (status === "saving") {
    tone = "moderate";
    text = "Saving to cloud";
  } else if (status === "pending" || status === "failed" || status === "consent-error") {
    tone = "moderate";
    text = "Cloud save failed — retry available";
    showRetry = true;
  } else if (status === "foreign-owner") {
    tone = "moderate";
    text = "Saved locally — cloud storage not enabled";
  } else {
    text = "Saved locally — cloud storage not enabled";
  }

  chip.textContent = text;
  chip.dataset.tone = tone;
  if (retry) retry.hidden = !showRetry;
}

function renderRoutineSaveStatus() {
  const chip = document.getElementById("routine-save-status");
  if (!chip) return;
  const retry = document.getElementById("retry-routine-save");
  const results = readScanResults();
  const status = results?.routineSave?.status || null;
  let tone = "unavailable";
  let text = results?.routineSnapshot ? "Routine saved on this device" : "Routine not saved to cloud yet";
  let showRetry = false;

  if (!results?.scanId) {
    text = "Routine saving unavailable";
  } else if (!cloudConfigured()) {
    text = "Routine saved on this device";
  } else if (status === "saved") {
    tone = "good";
    text = "Routine saved";
  } else if (status === "saving") {
    tone = "moderate";
    text = "Saving routine to cloud";
  } else if (status === "pending" || status === "failed" || status === "consent-error") {
    tone = "moderate";
    text = "Routine save failed — retry available";
    showRetry = true;
  } else if (status === "consent-required") {
    text = "Routine saved on this device — cloud storage not enabled";
  } else if (status === "unauthenticated" || status === "foreign-owner") {
    text = "Routine saved on this device";
  }

  chip.textContent = text;
  chip.dataset.tone = tone;
  if (retry) retry.hidden = !showRetry;
}

async function persistRoutineForCurrentScan(routine, scanResults = readScanResults()) {
  if (!routine || !scanResults?.scanId) return null;
  // Prefer the freshest local record so an in-flight scan save is not
  // overwritten with an older snapshot of the same scan.
  const latestResults = readScanResults();
  if (latestResults?.scanId === scanResults.scanId) scanResults = latestResults;
  const store = window.DebloatScanStore;
  const bridge = window.DebloatSupabase;
  const api = cloudConsentModule();
  const sanitized = store?.sanitizeForCloud ? store.sanitizeForCloud(routine) : routine;
  if (!sanitized) return null;
  // Keep the routine snapshot on the local scan record even when cloud storage
  // cannot be used, so the local report has the same saved routine.
  scanResults.routineSnapshot = sanitized;

  if (!store?.saveRoutineSnapshot || !bridge?.isReady?.() || !api?.loadConsent) {
    scanResults.routineSave = { status: "unconfigured", at: new Date().toISOString() };
    writeScanResults(scanResults);
    renderRoutineSaveStatus();
    return scanResults.routineSave;
  }
  const session = await bridge.getSession();
  if (!session?.user) {
    scanResults.routineSave = { status: "unauthenticated", at: new Date().toISOString() };
    writeScanResults(scanResults);
    renderRoutineSaveStatus();
    return scanResults.routineSave;
  }
  if (scanResults.ownerUserId && scanResults.ownerUserId !== session.user.id) {
    scanResults.routineSave = { status: "foreign-owner", at: new Date().toISOString() };
    writeScanResults(scanResults);
    renderRoutineSaveStatus();
    return scanResults.routineSave;
  }
  // Consent is loaded from the server (never prompted again here) immediately
  // before attempting to store the routine snapshot.
  const consent = await api.loadConsent(bridge.getClient(), session.user.id);
  if (!consent.ok) {
    scanResults.routineSave = {
      status: "consent-error",
      error: consent.error || "Could not verify cloud storage consent.",
      at: new Date().toISOString()
    };
    writeScanResults(scanResults);
    renderRoutineSaveStatus();
    return scanResults.routineSave;
  }
  if (!api.isGranted(consent)) {
    scanResults.routineSave = {
      status: "consent-required",
      consentStatus: consent.status || "none",
      at: new Date().toISOString()
    };
    writeScanResults(scanResults);
    renderRoutineSaveStatus();
    return scanResults.routineSave;
  }
  if (!scanResults.ownerUserId) scanResults.ownerUserId = session.user.id;
  scanResults.routineSave = { status: "saving", at: new Date().toISOString() };
  writeScanResults(scanResults);
  renderRoutineSaveStatus();
  const result = await store.saveRoutineSnapshot({
    client: bridge.getClient(),
    scanId: scanResults.scanId,
    routineSnapshot: sanitized,
    storage: localStorage
  });
  scanResults.routineSave = {
    status: result.status,
    remoteId: result.id || null,
    error: result.error || null,
    at: new Date().toISOString()
  };
  writeScanResults(scanResults);
  renderRoutineSaveStatus();
  return scanResults.routineSave;
}

async function flushPendingRoutines(scanResults = null) {
  const store = window.DebloatScanStore;
  const bridge = window.DebloatSupabase;
  if (!store?.syncPendingRoutines || !bridge?.getClient) {
    renderRoutineSaveStatus();
    return null;
  }
  try {
    const synced = await store.syncPendingRoutines({ client: bridge.getClient(), storage: localStorage });
    const current = scanResults || readScanResults();
    if (current?.scanId && (current.routineSave?.status === "pending" || current.routineSave?.status === "failed")) {
      const queued = typeof store.readPendingRoutines === "function" ? store.readPendingRoutines(localStorage) : [];
      const stillQueued = queued.some((entry) => entry.scanId === String(current.scanId));
      if (!stillQueued) {
        current.routineSave = {
          ...current.routineSave,
          status: "saved",
          error: null,
          at: new Date().toISOString()
        };
        writeScanResults(current);
      }
    }
    renderRoutineSaveStatus();
    return synced;
  } catch (error) {
    console.warn("[Routine] Could not sync pending routine snapshots.", error);
    renderRoutineSaveStatus();
    return null;
  }
}

async function maybeAutoSyncRoutine() {
  const initial = readScanResults();
  if (!initial?.scanId || !initial.routineSnapshot) return;
  const status = initial.routineSave?.status || null;
  // Previously blocked or signed-out attempts are re-checked so enabling cloud
  // storage later can still save the stored routine snapshot.
  if (status === "saved" || status === "foreign-owner") return;
  const bridge = window.DebloatSupabase;
  const api = cloudConsentModule();
  if (!bridge?.isReady?.() || !api?.loadConsent) return;
  const session = await bridge.getSession();
  if (!session?.user) return;
  if (initial.ownerUserId && initial.ownerUserId !== session.user.id) return;
  const consent = await api.loadConsent(bridge.getClient(), session.user.id);
  if (!consent.ok || !api.isGranted(consent)) return;
  const store = window.DebloatScanStore;
  const client = bridge.getClient();
  await flushPendingRoutines();
  const current = readScanResults();
  const queued = typeof store?.readPendingRoutines === "function"
    && store.readPendingRoutines(localStorage).some((entry) => entry.scanId === String(current?.scanId));
  if (current?.scanId && current.routineSnapshot && current.routineSave?.status !== "saved" && !queued) {
    const result = await store.saveRoutineSnapshot({
      client,
      scanId: current.scanId,
      routineSnapshot: current.routineSnapshot,
      storage: localStorage
    });
    current.routineSave = {
      status: result.status,
      remoteId: result.id || null,
      error: result.error || null,
      at: new Date().toISOString()
    };
    writeScanResults(current);
  }
  renderRoutineSaveStatus();
}

async function retryRoutineSave() {
  const results = readScanResults();
  if (!results?.routineSnapshot) return;
  results.routineSave = { status: "saving", at: new Date().toISOString() };
  writeScanResults(results);
  renderRoutineSaveStatus();
  await persistRoutineForCurrentScan(results.routineSnapshot, results);
  renderRoutineSaveStatus();
}

async function persistScanToAccount(scanResults, diagnostic) {
  const store = window.DebloatScanStore;
  const bridge = window.DebloatSupabase;
  const api = cloudConsentModule();
  if (!store || !bridge?.isReady?.() || !api?.loadConsent) {
    scanResults.cloudSave = { status: "unconfigured", at: new Date().toISOString() };
    writeScanResults(scanResults);
    renderCloudSaveStatus();
    return;
  }
  const session = await bridge.getSession();
  if (!session?.user) {
    scanResults.cloudSave = { status: "unauthenticated", at: new Date().toISOString() };
    writeScanResults(scanResults);
    renderCloudSaveStatus();
    return;
  }
  // A scan made while signed in belongs to that account. Do not upload it into
  // a different account that later uses the same browser.
  if (scanResults.ownerUserId && scanResults.ownerUserId !== session.user.id) {
    scanResults.cloudSave = { status: "foreign-owner", at: new Date().toISOString() };
    writeScanResults(scanResults);
    renderCloudSaveStatus();
    return;
  }
  // Consent is checked against the server record for this authenticated user
  // immediately before any upload, so revocation on another device stops new
  // uploads here too.
  const consent = await api.loadConsent(bridge.getClient(), session.user.id);
  if (!consent.ok) {
    scanResults.cloudSave = {
      status: "consent-error",
      error: consent.error || "Could not verify cloud storage consent.",
      at: new Date().toISOString()
    };
    writeScanResults(scanResults);
    renderCloudSaveStatus();
    return;
  }
  if (!api.isGranted(consent)) {
    scanResults.cloudSave = {
      status: "consent-required",
      consentStatus: consent.status || "none",
      at: new Date().toISOString()
    };
    writeScanResults(scanResults);
    renderCloudSaveStatus();
    return;
  }
  if (!scanResults.ownerUserId) {
    scanResults.ownerUserId = session.user.id;
  }
  scanResults.cloudSave = { status: "saving", at: new Date().toISOString() };
  writeScanResults(scanResults);
  renderCloudSaveStatus();
  const result = await store.saveScan({
    client: bridge.getClient(),
    scan: scanResults,
    surveySnapshot: readLocalJson("userProfile"),
    diagnostic,
    storage: localStorage
  });
  scanResults.cloudSave = {
    status: result.status,
    remoteId: result.id || null,
    duplicate: Boolean(result.duplicate),
    error: result.error || null,
    at: new Date().toISOString()
  };
  writeScanResults(scanResults);
  if (result.status === "saved") {
    notifyScanSaved(scanResults.scanId, result.id || null);
    // A routine generated before the scan row reached Supabase is queued; now
    // that the row exists it can be confirmed and cleared from the queue.
    await flushPendingRoutines(scanResults);
  }
  renderCloudSaveStatus();
}

function rebuildDiagnostic(scanResults) {
  const guided = guidedScanModule();
  if (!guided?.buildMeasurementDiagnostic || !scanResults) return null;
  try {
    return guided.buildMeasurementDiagnostic({
      scanSessionId: scanResults.scanSessionId || scanResults.scanId,
      algorithmVersion: scanResults.algorithmVersion,
      measurementVersion: scanResults.measurementVersion,
      captureStages: scanResults.captureStages || {},
      frameStats: scanResults.frameStats
    }, scanResults, {
      scanId: scanResults.scanId,
      aspect: scanResults.camera?.aspect,
      cameraWidth: scanResults.camera?.width,
      cameraHeight: scanResults.camera?.height,
      viewportWidth: scanResults.camera?.viewportWidth,
      viewportHeight: scanResults.camera?.viewportHeight,
      validationStatus: scanResults.validationStatus
    });
  } catch (error) {
    return null;
  }
}

async function retryCloudSave() {
  const results = readScanResults();
  if (!results) return;
  results.cloudSave = { status: "saving", at: new Date().toISOString() };
  writeScanResults(results);
  renderCloudSaveStatus();
  await persistScanToAccount(results, rebuildDiagnostic(results));
  renderCloudSaveStatus();
}

async function maybeAutoSyncScan() {
  const results = readScanResults();
  // Legacy scans have no cloudSave marker. They are imported only through the
  // explicit "Import existing scans" action, never uploaded silently.
  if (!results?.scanId || !results.cloudSave || results.cloudSave.status === "saved") return;
  const bridge = window.DebloatSupabase;
  const api = cloudConsentModule();
  if (!bridge?.isReady?.() || !api?.loadConsent) return;
  const session = await bridge.getSession();
  if (!session?.user) return;
  if (results.ownerUserId && results.ownerUserId !== session.user.id) {
    results.cloudSave = { status: "foreign-owner", at: new Date().toISOString() };
    writeScanResults(results);
    renderCloudSaveStatus();
    return;
  }
  if (!results.ownerUserId) {
    results.ownerUserId = session.user.id;
  }
  const consent = await api.loadConsent(bridge.getClient(), session.user.id);
  if (!consent.ok) {
    results.cloudSave = {
      status: "consent-error",
      error: consent.error || "Could not verify cloud storage consent.",
      at: new Date().toISOString()
    };
    writeScanResults(results);
    renderCloudSaveStatus();
    return;
  }
  if (!api.isGranted(consent)) {
    // Revoked or declined consent stops future uploads. Any pending local
    // records stay queued on this device and are not deleted.
    results.cloudSave = {
      status: "consent-required",
      consentStatus: consent.status || "none",
      at: new Date().toISOString()
    };
    writeScanResults(results);
    renderCloudSaveStatus();
    return;
  }
  const store = window.DebloatScanStore;
  if (!store) return;
  const client = bridge.getClient();
  try {
    const synced = await store.syncPending({ client, storage: localStorage });
    if (synced.synced > 0) {
      dispatchScanSyncEvent(synced.synced);
    }
    // saveScan resolves an existing row to a confirmed "saved" state and
    // inserts the scan if it was not in the queue, so the results page never
    // claims success before Supabase acknowledges the record.
    await persistScanToAccount(results, rebuildDiagnostic(results));
    return;
  } catch (error) {
    console.warn("[Results] Could not sync the pending scan.", error);
  }
  renderCloudSaveStatus();
}

function dispatchScanSyncEvent(count) {
  try {
    if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
      window.dispatchEvent(new CustomEvent("debloat:scan-saved", {
        detail: { synced: count }
      }));
    }
  } catch (error) { /* best-effort event */ }
}

async function initCloudStatus() {
  renderCloudSaveStatus();
  const bridge = window.DebloatSupabase;
  if (!bridge?.isReady?.()) return;
  try {
    const session = await bridge.getSession();
    if (!session?.user) {
      renderCloudSaveStatus();
      return;
    }
    await promptCloudConsentIfSignedIn();
    await maybeAutoSyncScan();
    await maybeAutoSyncRoutine();
  } catch (error) {
    console.warn("[Results] Cloud status check failed.", error);
  }
  renderCloudSaveStatus();
  renderRoutineSaveStatus();
}

function guidedScanStatus(text) {
  const element = document.getElementById("scan-status");
  if (element) element.textContent = text;
  const overlay = document.getElementById("prep-overlay");
  if (overlay && !overlay.hidden && overlay.dataset.mode === "loading") setPrepStatus(text);
}

function setGuidedInstruction(text) {
  const element = document.getElementById("liveness-instruction");
  if (element && element.textContent !== text) element.textContent = text;
}

function guidedScanFeedback(text, tone = "info") {
  const element = document.getElementById("scan-feedback");
  if (!element) return;
  if (element.textContent !== (text || "")) element.textContent = text || "";
  element.classList.toggle("is-warn", tone === "warn");
  element.classList.toggle("is-ok", tone === "ok");
}

function guidedScanShowError(message) {
  const error = document.getElementById("error-message");
  const actions = document.getElementById("scan-error-actions");
  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
  if (actions) actions.hidden = false;
}

function guidedScanClearError() {
  const error = document.getElementById("error-message");
  const actions = document.getElementById("scan-error-actions");
  if (error) { error.textContent = ""; error.hidden = true; }
  if (actions) actions.hidden = true;
}

function resetGuidedScanControls() {
  const guided = guidedScanModule();
  const total = guided?.SCAN_STAGES?.length || 6;
  const stepLabel = document.getElementById("scan-step-label");
  if (stepLabel) stepLabel.textContent = `Step 1 of ${total} \u00b7 Front`;
  document.querySelectorAll(".scan-stage-dot").forEach((dot, index) => {
    dot.classList.toggle("is-current", index === 0);
    dot.classList.remove("is-complete", "is-skipped");
  });
  setGuidedInstruction("Position your face inside the oval.");
  guidedScanFeedback("");
  const retry = document.getElementById("stage-retry");
  const skip = document.getElementById("stage-skip");
  if (retry) retry.hidden = true;
  if (skip) skip.hidden = true;
  const complete = document.getElementById("complete-scan");
  if (complete) {
    complete.disabled = true;
    complete.hidden = false;
  }
  const flash = document.getElementById("scan-capture-flash");
  if (flash) flash.classList.remove("is-active");
  guidedScanClearError();
}

function guidedScanRenderUI(state, outcome) {
  const guided = guidedScanModule();
  if (!guided || !state) return;
  const stages = guided.SCAN_STAGES;
  const stageDefinition = stages[state.stageIndex] || null;
  const stepLabel = document.getElementById("scan-step-label");
  if (stepLabel) {
    stepLabel.textContent = state.complete
      ? "Capture complete"
      : `Step ${state.stageIndex + 1} of ${stages.length} \u00b7 ${stageDefinition?.title || ""}`;
  }
  document.querySelectorAll(".scan-stage-dot").forEach((dot) => {
    const stage = state.stages[dot.dataset.stage];
    dot.classList.toggle("is-current", !state.complete && stageDefinition?.id === dot.dataset.stage);
    dot.classList.toggle("is-complete", stage?.status === "captured");
    dot.classList.toggle("is-skipped", stage?.status === "skipped" || stage?.status === "unavailable");
  });

  const instruction = outcome?.instruction || stageDefinition?.instruction || "Position your face inside the oval.";
  setGuidedInstruction(instruction);

  const capturedDefinition = stages.find((stage) => stage.id === outcome?.stageId);
  let feedback = "";
  let feedbackTone = outcome?.tone || "info";
  if (outcome?.status === "captured") feedback = `${capturedDefinition?.title || "Step"} captured.`;
  else if (outcome?.status === "retrying") feedback = "The two front samples did not match closely enough, so this step is repeating.";
  else if (outcome?.status === "unavailable") feedback = "This check is unavailable on this device and will be recorded as not measured.";
  else if (outcome?.status === "collecting" && stageDefinition && stageDefinition.kind !== "blink" && stageDefinition.kind !== "smile") {
    const current = state.stages[stageDefinition.id];
    feedback = `Valid frames recorded: ${current?.acceptedFrameCount || 0} / ${stageDefinition.requiredFrames}`;
  } else if (outcome?.status === "duplicate" && stageDefinition) {
    const current = state.stages[stageDefinition.id];
    feedback = `Valid frames recorded: ${current?.acceptedFrameCount || 0} / ${stageDefinition.requiredFrames}`;
  }

  // Keep the visible feedback in sync with live voice advisories that are not
  // already expressed by the engine's instruction.
  const advisory = typeof guidedScanRuntime !== "undefined" ? guidedScanRuntime?.advisory : null;
  if (advisory?.code && outcome?.status !== "captured" && outcome?.status !== "retrying") {
    const message = voiceCoachModule()?.QUALITY_MESSAGES?.[advisory.code];
    if (message) {
      feedback = message;
      feedbackTone = "warn";
    }
  }
  guidedScanFeedback(feedback, feedbackTone);

  const retry = document.getElementById("stage-retry");
  const skip = document.getElementById("stage-skip");
  if (retry) retry.hidden = state.complete;
  if (skip) {
    const skippable = stageDefinition && ["turn", "blink", "smile"].includes(stageDefinition.kind);
    skip.hidden = !skippable || state.complete;
    skip.textContent = stageDefinition?.kind === "turn" ? "Skip side view" : "Skip this step";
  }
}

function guidedScanFlash() {
  const flash = document.getElementById("scan-capture-flash");
  if (!flash) return;
  flash.classList.remove("is-active");
  void flash.offsetWidth;
  flash.classList.add("is-active");
}

function guidedScanDescribeError(error) {
  const name = error?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return { message: "Camera permission was denied. Allow camera access in your browser settings, then try again.", kind: "permission" };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "NotSupportedError") {
    return { message: "No usable camera was found on this device. You can continue on your phone with the QR code.", kind: "unavailable" };
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return { message: "The camera is busy in another app. Close other apps that use the camera, then try again.", kind: "busy" };
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return { message: "This camera does not support the requested settings. Retrying with default settings will usually work.", kind: "constraint" };
  }
  if (name === "TimeoutError") {
    return { message: "The camera did not start in time. Check that no other app is using it, then try again.", kind: "timeout" };
  }
  return { message: error?.message ? String(error.message) : "The camera could not start. Please try again.", kind: "unknown" };
}

function releaseGuidedCapture({ preservePreview = false } = {}) {
  const runtime = guidedScanRuntime;
  if (!runtime) return;
  window.DebloatPWA?.setBusy?.(false);
  runtime.running = false;
  if (runtime.rafId) window.cancelAnimationFrame(runtime.rafId);
  try { runtime.landmarker?.close?.(); } catch (error) { console.warn("[GuidedScan] Could not close the model.", error); }
  try { runtime.stream?.getTracks?.().forEach((track) => track.stop()); } catch (error) { console.warn("[GuidedScan] Could not stop the camera track.", error); }
  if (!preservePreview && runtime.video) {
    try {
      runtime.video.pause();
      runtime.video.srcObject = null;
    } catch (error) { console.warn("[GuidedScan] Could not detach the camera.", error); }
  }
  guidedScanRuntime = null;
}

function guidedScanFail(error, fallbackMessage) {
  console.error("[GuidedScan] Stop:", error);
  releaseGuidedCapture();
  cancelPrepToken({ skipFinish: true });
  try { getVoiceCoach()?.stop(); } catch (voiceError) { /* ignore cleanup error */ }
  cancelBrowserSpeech();
  const descriptor = guidedScanDescribeError(error);
  const message = fallbackMessage || descriptor.message;
  const loading = document.getElementById("camera-loading");
  const container = document.getElementById("camera-container");
  if (loading) loading.hidden = true;
  if (container) container.hidden = true;
  // Never leave the preparation overlay covering a camera or model failure.
  showPrepOverlay(false);
  setPrepMode("intro");
  const prepStart = document.getElementById("prep-start");
  if (prepStart) prepStart.disabled = false;
  guidedScanStatus("Camera stopped.");
  guidedScanFeedback("");
  guidedScanShowError(message);
  const startButton = document.getElementById("start-camera-btn");
  if (startButton) {
    startButton.hidden = false;
    startButton.textContent = "Retry Face Scan \u2192";
  }
  if (descriptor.kind === "unavailable" || /no usable camera/i.test(message)) {
    showCameraWarning(message);
  }
}

async function getGuidedCameraStream() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error("This browser does not expose a camera API.");
    error.name = "NotSupportedError";
    throw error;
  }
  const preferred = {
    audio: false,
    video: {
      facingMode: { ideal: "user" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 }
    }
  };
  try {
    return await navigator.mediaDevices.getUserMedia(preferred);
  } catch (error) {
    if (error?.name === "OverconstrainedError" || error?.name === "ConstraintNotSatisfiedError") {
      console.warn("[GuidedScan] Preferred constraints rejected; retrying with defaults.", error);
      return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } });
    }
    throw error;
  }
}

function waitForGuidedVideo(video, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", ready);
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("canplay", ready);
      video.removeEventListener("error", failed);
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };
    const ready = () => {
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) finish(resolve);
    };
    const failed = () => {
      const error = new Error("Camera playback failed.");
      error.name = "NotReadableError";
      finish(reject, error);
    };
    const timer = window.setTimeout(() => {
      const error = new Error("The camera did not become ready in time.");
      error.name = "TimeoutError";
      finish(reject, error);
    }, timeoutMs);
    video.addEventListener("loadedmetadata", ready);
    video.addEventListener("loadeddata", ready);
    video.addEventListener("canplay", ready);
    video.addEventListener("error", failed);
    ready();
  });
}

async function createGuidedFaceLandmarker(onStatus) {
  let vision;
  try {
    vision = await import(GUIDED_SCAN_CDN);
  } catch (error) {
    throw new Error("Could not download the face-tracking library. Check your connection and try again.");
  }
  const fileset = await vision.FilesetResolver.forVisionTasks(GUIDED_SCAN_WASM);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: GUIDED_SCAN_MODEL, delegate },
    runningMode: "VIDEO",
    numFaces: 2,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true
  });
  onStatus?.("Starting the face model\u2026");
  try {
    return await vision.FaceLandmarker.createFromOptions(fileset, options("GPU"));
  } catch (gpuError) {
    console.warn("[GuidedScan] GPU delegate unavailable; falling back to CPU.", gpuError);
    onStatus?.("Starting the face model on CPU\u2026");
    try {
      return await vision.FaceLandmarker.createFromOptions(fileset, options("CPU"));
    } catch (cpuError) {
      throw new Error("The face model could not load. Check your connection and try again.");
    }
  }
}

function guidedScanBrightness(video, canvas, context) {
  try {
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const width = canvas.width;
    const height = canvas.height;
    const pixels = context.getImageData(0, 0, width, height).data;
    const count = pixels.length / 4;
    let total = 0;
    let clipped = 0;
    const luminance = (index) => pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114;
    for (let index = 0; index < pixels.length; index += 4) {
      const value = luminance(index);
      total += value;
      if (value > 245) clipped += 1;
    }
    // Mean absolute gradient is a cheap sharpness proxy on the small quality
    // canvas. It only drives an advisory warning; capture is never blocked on it.
    let gradient = 0;
    let gradientCount = 0;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const index = (y * width + x) * 4;
        const center = luminance(index);
        gradient += Math.abs(center - luminance(index + 4)) + Math.abs(center - luminance(index + width * 4));
        gradientCount += 2;
      }
    }
    return {
      brightness: total / count,
      clippedFraction: clipped / count,
      sharpness: gradientCount ? gradient / gradientCount : 0
    };
  } catch (error) {
    return { brightness: 128, clippedFraction: 0, sharpness: 12 };
  }
}

function guidedCoverPoint(point, video, boxWidth, boxHeight) {
  const scale = Math.max(boxWidth / Math.max(video.videoWidth, 1), boxHeight / Math.max(video.videoHeight, 1));
  const drawWidth = video.videoWidth * scale;
  const drawHeight = video.videoHeight * scale;
  return {
    x: (boxWidth - drawWidth) / 2 + point.x * drawWidth,
    y: (boxHeight - drawHeight) / 2 + point.y * drawHeight
  };
}

function drawGuidedOverlay(canvas, context, video, state, outcome, results) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !video.videoWidth) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const landmarks = results?.faceLandmarks?.[0];
  if (!Array.isArray(landmarks) || !landmarks.length) return;

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const point of landmarks) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const topLeft = guidedCoverPoint({ x: minX, y: minY }, video, width, height);
  const bottomRight = guidedCoverPoint({ x: maxX, y: maxY }, video, width, height);
  const centerX = (topLeft.x + bottomRight.x) / 2;
  const centerY = (topLeft.y + bottomRight.y) / 2;
  const radius = Math.max(bottomRight.x - topLeft.x, bottomRight.y - topLeft.y) * 0.58;

  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.strokeStyle = "rgba(0, 229, 255, 0.6)";
  context.lineWidth = 1.5;
  context.stroke();

  const progress = Math.max(0, Math.min(1, outcome?.progress || 0));
  if (progress > 0) {
    context.beginPath();
    context.arc(centerX, centerY, radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    context.strokeStyle = "#00e5ff";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.stroke();
  }

  const keyPoints = [1, 10, 33, 61, 105, 152, 172, 234, 263, 291, 332, 397, 454];
  context.fillStyle = "rgba(0, 229, 255, 0.85)";
  for (const index of keyPoints) {
    const point = landmarks[index];
    if (!point) continue;
    const mapped = guidedCoverPoint(point, video, width, height);
    context.beginPath();
    context.arc(mapped.x, mapped.y, 2.2, 0, Math.PI * 2);
    context.fill();
  }
}

function finishGuidedScan(state) {
  const guided = guidedScanModule();
  const runtime = guidedScanRuntime;
  if (!guided || !runtime?.running) return;
  runtime.running = false;
  if (runtime.rafId) window.cancelAnimationFrame(runtime.rafId);

  const video = runtime.video;
  const aspect = video?.videoWidth && video?.videoHeight ? video.videoWidth / video.videoHeight : 1;
  const summary = guided.finalizeScanSession(state);
  const initialCapture = summary.captureStages.frontInitial;
  const finalCapture = summary.captureStages.frontFinal;
  const sessionMetrics = guided.calculateSessionMetrics(summary, aspect);
  const neutralCaptured = Boolean(summary.validation.neutralFrontalCaptured && sessionMetrics);
  const stability = summary.validation.measurementStability || {};
  const repeatability = sessionMetrics?.repeatability || null;
  const repeatabilityLevel = repeatability?.available ? repeatability.level : "unavailable";
  const limitations = [
    "Facial measurements are geometric ratios from a 2D camera view. They are not centimetres, medical findings, or attractiveness ratings.",
    "Pose is estimated from landmark geometry and cross-checked with the facial transformation matrix; an ordinary webcam cannot produce a calibrated 3D scan.",
    "Blink and smile confirm the requested interaction only. They are not secure biometric liveness or identity verification."
  ];
  if (summary.validation.skippedStages.length) {
    limitations.push(`Skipped stages: ${summary.validation.skippedStages.join(", ")}. Frontal measurements rely only on completed neutral captures.`);
  }
  if (summary.validation.unavailableStages.length) {
    limitations.push(`Unavailable stages on this device: ${summary.validation.unavailableStages.join(", ")}.`);
  }
  if (repeatabilityLevel === "moderate" || repeatabilityLevel === "variable") {
    limitations.push("The first and last frontal captures did not match closely. The measurements are shown, but repeatability is limited and a second scan is recommended.");
  }
  if (!neutralCaptured) {
    limitations.push("No complete neutral frontal capture was available, so facial measurements are marked unavailable.");
  }

  const scanResults = {
    scanId: (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `scan-${Date.now().toString(36)}`),
    timestamp: new Date().toISOString(),
    algorithmVersion: guided.ALGORITHM_VERSION,
    measurementVersion: sessionMetrics?.measurementVersion || guided.MEASUREMENT_VERSION || null,
    validationStatus: neutralCaptured ? "valid" : "incomplete",
    acceptedFrameCount: neutralCaptured ? (Number(initialCapture?.acceptedFrameCount) || 0) + (Number(finalCapture?.acceptedFrameCount) || 0) : 0,
    confidence: neutralCaptured ? repeatabilityLevel : "unavailable",
    captureStages: summary.captureStages,
    sideObservations: summary.sideObservations,
    validation: summary.validation,
    frameStats: summary.frameStats,
    scanSessionId: summary.scanSessionId || null,
    camera: {
      width: video?.videoWidth || null,
      height: video?.videoHeight || null,
      aspect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight
    },
    quality: {
      frontInitial: initialCapture?.quality || null,
      frontFinal: finalCapture?.quality || null
    },
    limitations,
    cloudSave: { status: "saving", at: new Date().toISOString() },
    ...(sessionMetrics || {})
  };

  let cloudDiagnostic = null;
  try {
    cloudDiagnostic = guided.buildMeasurementDiagnostic(summary, sessionMetrics, {
      scanId: scanResults.scanId,
      algorithmVersion: scanResults.algorithmVersion,
      aspect,
      cameraWidth: video?.videoWidth,
      cameraHeight: video?.videoHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      validationStatus: scanResults.validationStatus
    });
  } catch (error) {
    console.warn("[Measure] Could not build the diagnostic report.", error);
  }

  try {
    localStorage.setItem("scanResults", JSON.stringify(scanResults));
  } catch (error) {
    console.warn("[GuidedScan] Could not save scan results locally.", error);
    guidedScanShowError("The scan finished, but this browser could not save the result. Free some storage and try again.");
  }

  try {
    localStorage.setItem(SCAN_COMPLETED_MARKER_KEY, "1");
    sessionStorage.setItem(SCAN_COMPLETED_MARKER_KEY, "1");
  } catch (error) { /* completion marker is best-effort */ }
  returningScanUser = true;
  applyQuickScanAvailability();

  // Development diagnostics stay on this device. They are never sent to the AI
  // provider, and they contain no images, video, or raw landmark coordinates.
  if (measurementDiagnosticsEnabled() && cloudDiagnostic) {
    try {
      recordMeasurementDiagnostic(cloudDiagnostic);
    } catch (error) {
      console.warn("[Measure] Could not store the local diagnostic report.", error);
    }
  }

  // Cloud saving is asynchronous and only reports success after Supabase
  // acknowledges the row. A failure leaves the scan queued on this device.
  persistScanToAccount(scanResults, cloudDiagnostic);

  const completeButton = document.getElementById("complete-scan");
  if (completeButton) {
    completeButton.disabled = !neutralCaptured;
    completeButton.hidden = false;
  }
  const retry = document.getElementById("stage-retry");
  const skip = document.getElementById("stage-skip");
  if (retry) retry.hidden = true;
  if (skip) skip.hidden = true;

  if (neutralCaptured) {
    guidedScanStatus("Analysis complete. Measurements were calculated from the two validated frontal captures.");
    setGuidedInstruction("Final facial capture complete. Review your measurements below.");
    const repeated = repeatabilityLevel === "repeatable";
    guidedScanFeedback(
      repeated
        ? "Both frontal captures matched closely, so repeatability is good."
        : "Capture finished, but the two frontal captures differed. A second scan is recommended.",
      repeated ? "ok" : "warn"
    );
    if (voiceReady && !voiceGuidanceMuted()) {
      getVoiceCoach()?.announceScanCompletion(
        voiceCoachModule()?.COMPLETION_MESSAGE
          || "Excellent! Your facial captures are complete. We are now analyzing your measurements."
      );
    }
  } else {
    guidedScanStatus("Capture incomplete. Facial measurements were not produced.");
    setGuidedInstruction("The scan could not produce reliable measurements. Please retry.");
    guidedScanFeedback("No validated neutral frontal capture was completed.", "warn");
    if (voiceReady && !voiceGuidanceMuted()) {
      getVoiceCoach()?.speakPriorityInstruction(
        "The scan could not produce reliable measurements. Please try again when your face is fully visible.",
        { key: "scan-incomplete", stageId: "complete", force: true, cooldownMs: 0 }
      );
    }
  }

  releaseGuidedCapture({ preservePreview: true });
}

/* ------------------------------------------------------------------ */
/* Preparation countdown                                               */
/* ------------------------------------------------------------------ */

function setPrepCountdown(value) {
  const countdown = document.getElementById("prep-countdown");
  if (countdown) countdown.textContent = String(value);
  const ring = document.getElementById("prep-ring-progress");
  if (ring) {
    const circumference = 2 * Math.PI * 52;
    const clamped = Math.max(0, Math.min(PREPARE_SECONDS, Number(value) || 0));
    ring.style.strokeDashoffset = String(circumference * (1 - clamped / PREPARE_SECONDS));
  }
}

function setPrepStatus(text) {
  const status = document.getElementById("prep-status");
  if (status && status.textContent !== text) status.textContent = text;
}

function setPrepFinal(active) {
  const ring = document.querySelector(".prep-ring");
  if (ring) ring.classList.toggle("is-final", Boolean(active));
}

function showPrepOverlay(visible) {
  const overlay = document.getElementById("prep-overlay");
  if (overlay) overlay.hidden = !visible;
  document.body.classList.toggle("prep-lock", Boolean(visible));
}

function setPrepMode(mode) {
  const overlay = document.getElementById("prep-overlay");
  if (overlay) overlay.dataset.mode = mode;
  const start = document.getElementById("prep-start");
  if (start) {
    start.hidden = mode !== "intro";
    if (mode === "intro") start.disabled = false;
  }
}

function cancelPrepToken({ skipFinish = false } = {}) {
  if (!prepRuntime) return null;
  const token = prepRuntime;
  token.cancelled = true;
  if (skipFinish) token.quickSkipped = true;
  if (typeof token.resolveCountdown === "function") token.resolveCountdown();
  if (token.interval) window.clearInterval(token.interval);
  prepRuntime = null;
  return token;
}

function openPrepIntro() {
  if (!document.getElementById("prep-overlay")) return;
  setPrepMode("intro");
  setPrepFinal(false);
  setPrepCountdown(PREPARE_SECONDS);
  setPrepStatus(returningScanUser
    ? "Welcome back. Tap Quick Scan to skip the briefing, or review the five steps and start the full guided scan."
    : "Review these five steps, then tap Start Face Scan.");
  if (voiceGuidanceMuted()) {
    setPrepVoiceStatus(voiceMutedForRun || quickScanMode ? "Voice stopped" : "Voice guidance off", "off");
  } else {
    setPrepVoiceStatus(voiceReady ? "Voice guidance ON" : "Voice guidance ready", voiceReady ? "on" : "pending");
  }
  showPrepOverlay(true);
  syncVoicePreferenceControls();
  const start = document.getElementById("prep-start");
  if (start) {
    try { start.focus({ preventScroll: true }); } catch (error) { /* ignore */ }
  }
}

function interruptPreparation(runtime) {
  if (!prepRuntime) return;
  cancelPrepToken();
  showPrepOverlay(false);
  if (runtime) {
    runtime.preparationActive = false;
    runtime.phase = "verified";
  }
  try { getVoiceCoach()?.stop(); } catch (error) { console.warn("[Voice] Could not stop the voice coach.", error); }
  cancelBrowserSpeech();
  voiceReady = false;
  const startButton = document.getElementById("start-camera-btn");
  if (startButton) {
    startButton.hidden = false;
    startButton.textContent = "Resume Scan Setup \u2192";
  }
  setGuidedInstruction("Preparation paused. Tap Resume Scan Setup when you are ready.");
  guidedScanStatus("Preparation paused. Adjust your lighting or position, then resume.");
}

function enterQuickScanNow(runtime) {
  if (!runtime?.running || !runtime.state) return false;
  cancelPrepToken({ skipFinish: true });
  showPrepOverlay(false);
  runtime.preparationActive = false;
  runtime.quickScan = true;
  runtime.phase = "verified";
  beginGuidedScanning(runtime);
  return true;
}

async function handleQuickScanClick() {
  // Cancel any active speech synchronously inside the click gesture, before
  // awaiting auth or starting the camera, so guidance stops immediately.
  quickScanMode = true;
  voiceMutedForRun = true;
  stopVoiceGuidance();
  if (!(await enforceScanAuthentication())) return;
  const runtime = guidedScanRuntime;
  if (scanStartInProgress) {
    setPrepStatus("Quick Scan enabled. Starting the camera and face model\u2026");
    setPrepVoiceStatus("Voice stopped", "off");
    guidedScanStatus("Quick Scan enabled. Starting the camera and face model\u2026");
    return;
  }
  if (runtime?.running) {
    if (runtime.phase === "scanning") {
      guidedScanStatus("Quick Scan active. Voice guidance is stopped; follow the on-screen steps.");
      return;
    }
    if ((runtime.phase === "verifying" || runtime.phase === "verified" || runtime.phase === "preparing") && runtime.state) {
      if (enterQuickScanNow(runtime)) return;
    }
    setPrepStatus("Quick Scan enabled. Starting the camera and face model\u2026");
    setPrepVoiceStatus("Voice stopped", "off");
    guidedScanStatus("Quick Scan enabled. Starting the camera and face model\u2026");
    return;
  }
  await startCameraScan();
}

function handleStopVoiceClick() {
  stopVoiceGuidance();
  if (prepRuntime) {
    setPrepStatus("Voice guidance stopped. Follow the on-screen steps, or tap Quick Scan to skip the briefing.");
  } else if (guidedScanRuntime?.phase === "scanning") {
    guidedScanStatus("Voice guidance stopped. Follow the on-screen instructions.");
  } else {
    guidedScanStatus("Voice guidance stopped. Every instruction stays on screen.");
  }
}

function handleVoicePreferenceChange(event) {
  const disabled = Boolean(event?.target?.checked);
  setVoicePreferenceDisabled(disabled);
  if (!disabled) return;
  stopVoiceGuidance();
  if (prepRuntime) {
    setPrepStatus("Voice guidance is off for future scans. Follow the on-screen steps, or tap Quick Scan to skip the briefing.");
  } else {
    guidedScanStatus("Voice guidance is off for future scans. Every instruction stays on screen.");
  }
}

async function beginPreparation(runtime) {
  if (!runtime || runtime.phase !== "verified" || runtime.preparationActive) return;
  runtime.preparationActive = true;
  runtime.phase = "preparing";

  const coach = getVoiceCoach();
  const module = voiceCoachModule();
  const token = { cancelled: false, interval: null, resolveCountdown: null, quickSkipped: false };
  prepRuntime = token;

  showPrepOverlay(true);
  setPrepMode("counting");
  setPrepFinal(false);
  setPrepCountdown(PREPARE_SECONDS);
  setPrepStatus("Listen to the guidance before we begin.");
  const muted = voiceGuidanceMuted();
  setPrepVoiceStatus(muted ? "Voice stopped" : voiceReady ? "Voice guidance ON" : "Voice unavailable", muted ? "off" : voiceReady ? "on" : "off");
  guidedScanStatus(muted
    ? "Preparation in progress. Follow the on-screen steps."
    : "Preparation in progress. Listen to the voice coach.");

  const cancelled = () => token.cancelled || token.quickSkipped || !runtime.running;
  const segments = module?.BRIEFING_SEGMENTS || [];

  let remaining = PREPARE_SECONDS;
  const countdownDone = new Promise((resolve) => {
    token.resolveCountdown = resolve;
    token.interval = window.setInterval(() => {
      if (cancelled()) {
        window.clearInterval(token.interval);
        resolve();
        return;
      }
      remaining -= 1;
      setPrepCountdown(Math.max(0, remaining));
      if (remaining <= 0) {
        window.clearInterval(token.interval);
        resolve();
      }
    }, 1000);
  });

  // Speak the briefing segment by segment so the caption always matches the
  // voice. If speech is unavailable we fall back to reading-time pacing.
  const briefingDone = (async () => {
    for (const segment of segments) {
      if (cancelled()) return;
      setPrepStatus(segment);
      let spoken = false;
      if (coach && voiceReady) {
        spoken = await coach.speakBlocking(segment);
      }
      if (cancelled()) return;
      if (!spoken) {
        // Captions-only pacing keeps the on-screen briefing readable when the
        // device cannot speak (or speech was interrupted).
        const seconds = module?.estimateSpeechDuration ? module.estimateSpeechDuration(segment) : 3;
        await delay(Math.max(1600, seconds * 900));
      }
    }
  })();

  // The countdown and the briefing must both finish. If the briefing runs
  // longer, the phase is extended rather than cutting the voice off.
  await Promise.all([countdownDone, briefingDone]);
  if (cancelled()) {
    if (!token.quickSkipped) finishPreparation(runtime, token, false);
    return;
  }

  setPrepStatus("Almost ready. Your scan begins in three, two, one\u2026");
  await runFinalCountdown(runtime, token, coach);
  if (cancelled()) {
    if (!token.quickSkipped) finishPreparation(runtime, token, false);
    return;
  }
  finishPreparation(runtime, token, true);
}

async function runFinalCountdown(runtime, token, coach) {
  setPrepFinal(true);
  const module = voiceCoachModule();
  const words = module?.COUNTDOWN_WORDS || ["Three.", "Two.", "One.", "Let's begin!"];
  const numbers = [3, 2, 1];
  const cancelled = () => token.cancelled || !runtime.running;
  for (let index = 0; index < numbers.length; index += 1) {
    if (cancelled()) return;
    setPrepCountdown(numbers[index]);
    setPrepStatus(words[index]);
    if (coach && voiceReady) {
      // Wait for the real utterance to finish. The extra delay is only a
      // minimum visual beat; it never cuts the voice off with a hard timeout.
      await Promise.all([coach.speakBlocking(words[index]), delay(900)]);
    } else {
      await delay(900);
    }
  }
  if (cancelled()) return;
  setPrepCountdown(0);
  setPrepStatus(words[words.length - 1]);
  if (coach && voiceReady) {
    await Promise.all([coach.speakBlocking(words[words.length - 1]), delay(1100)]);
  } else {
    await delay(700);
  }
}

function finishPreparation(runtime, token, start) {
  if (token && token.interval) window.clearInterval(token.interval);
  if (prepRuntime === token) prepRuntime = null;
  showPrepOverlay(false);
  if (!runtime) return;
  runtime.preparationActive = false;
  if (start && runtime.running) {
    beginGuidedScanning(runtime);
    return;
  }
  runtime.phase = "verified";
  getVoiceCoach()?.stop();
  cancelBrowserSpeech();
  voiceReady = false;
  const startButton = document.getElementById("start-camera-btn");
  if (startButton) {
    startButton.hidden = false;
    startButton.textContent = "Resume Scan Setup \u2192";
  }
  setGuidedInstruction("Preparation paused. Tap Resume Scan Setup when you are ready.");
  guidedScanStatus("Preparation paused. Adjust your lighting or position, then resume.");
}

function beginGuidedScanning(runtime) {
  const guided = guidedScanModule();
  if (!guided || !runtime?.state) return;
  window.DebloatPWA?.setBusy?.(true);
  runtime.phase = "scanning";
  runtime.lastAnnouncedStageId = null;
  runtime.lastPose = null;
  runtime.hadFace = false;
  runtime.advisory = null;
  runtime.state.lastTimestamp = -1;
  const startButton = document.getElementById("start-camera-btn");
  if (startButton) startButton.hidden = true;
  const container = document.getElementById("camera-container");
  if (container) container.hidden = false;
  const first = guided.SCAN_STAGES[0];
  if (first) {
    setGuidedInstruction(first.instruction);
    const coach = getVoiceCoach();
    if (coach && voiceReady && !voiceGuidanceMuted()) {
      // Announce the first stage immediately instead of waiting for the first
      // analysed frame, then let frame feedback take over.
      runtime.lastAnnouncedStageId = first.id;
      coach.announceStageChange(first.id, first.instruction);
    }
  }
  guidedScanStatus(runtime.quickScan || quickScanMode
    ? "Quick Scan in progress. Follow the on-screen guide."
    : "Scan in progress. Follow the voice and the on-screen guide.");
  if (voiceGuidanceMuted()) {
    setVoiceStatus("Voice stopped", "off");
  } else {
    setVoiceStatus(voiceReady ? "Voice guidance ON" : "Voice unavailable", voiceReady ? "on" : "off");
  }
}

function replayCurrentInstruction() {
  const coach = getVoiceCoach();
  const guided = guidedScanModule();
  const runtime = guidedScanRuntime;
  if (!coach) return;
  if (!voiceReady) {
    ensureVoiceReady().then((ok) => { if (ok) replayCurrentInstruction(); });
    return;
  }
  const stageDefinition = runtime?.state && guided ? guided.SCAN_STAGES[runtime.state.stageIndex] : null;
  const onScreen = document.getElementById("liveness-instruction")?.textContent?.trim();
  const text = stageDefinition?.instruction || onScreen;
  if (!text) return;
  if (stageDefinition) {
    // Replay the canonical instruction for the stage the scan is actually on,
    // restarting it cleanly rather than stacking a duplicate.
    coach.replayCurrent(stageDefinition.id, text);
  } else {
    coach.speakInstruction(text, { key: "replay:current", stageId: null, force: true });
  }
}

async function retryVoiceGuidance() {
  if (voiceInitializing) return;
  const coach = getVoiceCoach();
  if (coach) {
    try { coach.resume(); } catch (error) { console.warn("[Voice] Resume before retry failed", error); }
  }
  voiceReady = false;
  setVoiceRetryEnabled(false);
  try {
    const ok = await ensureVoiceReady();
    if (!ok) return;
    // During preparation the briefing picks the voice back up on its next
    // segment; replaying a stage instruction here would interrupt it.
    if (prepRuntime) return;
    guidedScanFeedback("Voice guidance is active again.", "ok");
    replayCurrentInstruction();
  } finally {
    setVoiceRetryEnabled(true);
  }
}

function computeAdvisory({ runtime, guided, landmarks, faceCount, quality, stageKind, outcome }) {
  if (faceCount === 0) {
    return runtime.hadFace ? { code: "tracking-lost" } : null;
  }
  runtime.hadFace = true;

  if (guided?.poseFromLandmarks && Array.isArray(landmarks) && stageKind !== "blink" && stageKind !== "smile") {
    const pose = guided.poseFromLandmarks(landmarks);
    if (pose) {
      const previous = runtime.lastPose;
      runtime.lastPose = { yaw: pose.yaw, at: performance.now() };
      if (previous) {
        const deltaSeconds = (runtime.lastPose.at - previous.at) / 1000;
        if (deltaSeconds > 0.03 && deltaSeconds < 1.5) {
          const speed = Math.abs(pose.yaw - previous.yaw) / deltaSeconds;
          if (speed > 140) return { code: "too-fast" };
        }
      }
    }
  }

  if (quality && Number.isFinite(quality.sharpness) && quality.sharpness < BLUR_SHARPNESS_MIN && outcome?.status === "collecting") {
    return { code: "blur" };
  }
  return null;
}

function syncVoiceForOutcome(runtime, state, outcome) {
  const coach = getVoiceCoach();
  const guided = guidedScanModule();
  if (!coach || !guided || !runtime) return;
  if (!voiceReady) return;

  const stages = guided.SCAN_STAGES;
  const activeDefinition = stages[state.stageIndex] || null;
  const activeId = activeDefinition?.id || null;
  // Required spoken quality lines come from the coach's canonical table. For
  // unmapped engine reasons, keep the engine's more specific instruction.
  const voiceModule = voiceCoachModule();
  const canonical = (code) => (voiceModule?.QUALITY_MESSAGES?.[code] ? null : outcome?.instruction);

  if (outcome?.stageCaptured) {
    coach.announceCaptureSuccess("Perfect! This position has been captured.", activeId);
    if (activeId && activeId !== runtime.lastAnnouncedStageId) {
      runtime.lastAnnouncedStageId = activeId;
      coach.announceStageChange(activeId, activeDefinition.instruction);
    }
    return;
  }

  if (outcome?.status === "retrying") {
    coach.announceQualityWarning("frontal-inconsistency", canonical("frontal-inconsistency"), activeId);
    return;
  }

  if (activeId && activeId !== runtime.lastAnnouncedStageId && !state.complete) {
    runtime.lastAnnouncedStageId = activeId;
    coach.announceStageChange(activeId, activeDefinition.instruction);
    return;
  }

  if (state.complete) return;

  const advisory = runtime.advisory;
  if (advisory?.code === "tracking-lost") {
    coach.announceQualityWarning("tracking-lost", null, activeId);
    return;
  }
  if (outcome?.reason) {
    coach.announceQualityWarning(outcome.reason, canonical(outcome.reason), activeId);
    return;
  }
  if (advisory?.code === "blur") {
    coach.announceQualityWarning("blur", null, activeId);
    return;
  }
  if (advisory?.code === "too-fast") {
    coach.announceQualityWarning("too-fast", null, activeId);
  }
}

async function handleStartClick() {
  if (!(await enforceScanAuthentication())) return;
  if (scanStartInProgress) return;
  const runtime = guidedScanRuntime;
  if (runtime?.running) {
    if (runtime.phase === "verified" && !runtime.preparationActive) {
      await ensureVoiceReady();
      if (runtime.phase === "verified") await beginPreparation(runtime);
    }
    return;
  }
  await startCameraScan();
}

async function startCameraScan() {
  if (guidedScanRuntime?.running || scanStartInProgress) return;
  const guided = guidedScanModule();
  const startButton = document.getElementById("start-camera-btn");
  const loading = document.getElementById("camera-loading");
  const container = document.getElementById("camera-container");
  const video = document.getElementById("camera-video");
  const canvas = document.getElementById("face-overlay");
  const qualityCanvas = document.getElementById("quality-canvas");

  if (!guided) {
    guidedScanShowError("The guided scan engine did not load. Please reload the page and try again.");
    return;
  }
  if (!startButton || !container || !video || !canvas) {
    guidedScanShowError("The scan interface is missing required elements. Please reload the page.");
    return;
  }

  resetGuidedScanControls();
  scanStartInProgress = true;
  startButton.hidden = true;
  container.hidden = true;
  const cameraWarning = document.getElementById("camera-warning");
  if (cameraWarning) cameraWarning.hidden = true;

  // Keep the preparation screen visible while the browser unlocks speech and
  // the camera/model boot, and mirror real progress into it.
  setPrepMode("loading");
  showPrepOverlay(true);
  if (quickScanMode) {
    setPrepStatus("Quick Scan starting. Skipping spoken guidance and countdowns\u2026");
    setPrepVoiceStatus("Voice stopped", "off");
    guidedScanStatus("Quick Scan starting. Skipping guidance\u2026");
  } else {
    setPrepStatus("Starting voice guidance\u2026");
    setPrepVoiceStatus(voiceReady ? "Voice guidance ON" : "Starting voice\u2026", voiceReady ? "on" : "pending");
    // Audio is initialised inside this click gesture, before the camera and the
    // preparation countdown, so mobile browsers allow speech to start.
    guidedScanStatus("Starting voice guidance\u2026");
    await ensureVoiceReady();
    if (quickScanMode) {
      setPrepStatus("Quick Scan starting. Skipping spoken guidance and countdowns\u2026");
      setPrepVoiceStatus("Voice stopped", "off");
      guidedScanStatus("Quick Scan starting. Skipping guidance\u2026");
    } else if (voiceGuidanceMuted()) {
      setPrepStatus("Starting the camera\u2026");
      setPrepVoiceStatus("Voice guidance off", "off");
    }
  }

  guidedScanStatus(quickScanMode
    ? "Quick Scan starting. Requesting camera permission\u2026"
    : "Requesting camera permission\u2026");
  if (loading) {
    loading.hidden = false;
    loading.textContent = "Requesting camera permission\u2026";
  }

  const runtime = {
    running: true,
    phase: "starting",
    preparationActive: false,
    faceVerified: false,
    verifyStartedAt: 0,
    lastAnnouncedStageId: null,
    lastPose: null,
    hadFace: false,
    advisory: null,
    stream: null,
    landmarker: null,
    rafId: null,
    video,
    state: null
  };
  guidedScanRuntime = runtime;

  try {
    const stream = await getGuidedCameraStream();
    runtime.stream = stream;
    stream.getVideoTracks?.().forEach((track) => {
      track.addEventListener("ended", () => {
        if (guidedScanRuntime?.running) {
          const error = new Error("The camera disconnected.");
          error.name = "NotReadableError";
          guidedScanFail(error, "The camera disconnected. Reconnect it and retry the scan.");
        }
      });
    });
    guidedScanStatus("Camera permission granted. Starting playback\u2026");
    if (loading) loading.textContent = "Starting camera playback\u2026";
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    container.hidden = false;
    await waitForGuidedVideo(video);
    await video.play();
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error("The camera reported an invalid frame size.");
    }

    if (loading) loading.hidden = true;
    guidedScanStatus(`Camera ready (${video.videoWidth}\u00d7${video.videoHeight}). Loading the face model\u2026`);

    const landmarker = await createGuidedFaceLandmarker((message) => guidedScanStatus(message));
    runtime.landmarker = landmarker;
    guidedScanStatus("Face model ready. Everything is measured locally on this device.");

    const state = guided.createScanState();
    runtime.state = state;
    guidedScanRenderUI(state, null);
    container.hidden = false;
    if (quickScanMode) {
      // Quick Scan jumps straight to the real capture stages. The engine's
      // visual positioning cues, quality gates and landmark validation remain
      // fully active; only the briefing and countdown are skipped.
      runtime.quickScan = true;
      runtime.phase = "verified";
      runtime.verifyStartedAt = performance.now();
      showPrepOverlay(false);
      beginGuidedScanning(runtime);
    } else {
      runtime.phase = "verifying";
      runtime.verifyStartedAt = performance.now();
      guidedScanStatus("Camera and face model ready. Position your face inside the oval\u2026");
    }

    const qualityContext = qualityCanvas?.getContext("2d", { willReadFrequently: true });
    const overlayContext = canvas.getContext("2d");
    let lastTimestamp = -1;
    let lastDetectAt = 0;
    let lastQualityAt = 0;
    let quality = { brightness: 128, clippedFraction: 0, sharpness: 12 };

    const step = () => {
      if (!runtime.running) return;
      runtime.rafId = window.requestAnimationFrame(step);
      if (video.readyState < 2 || !video.videoWidth) return;

      const now = performance.now();
      // Throttle model inference to roughly 30 fps so the main thread stays
      // responsive on phones, while still sampling unique decoded frames.
      if (now - lastDetectAt < 30) return;

      const timestamp = video.currentTime;
      if (!(timestamp > lastTimestamp + 0.0005)) return;
      lastTimestamp = timestamp;
      lastDetectAt = now;

      let results;
      try {
        results = landmarker.detectForVideo(video, now);
      } catch (error) {
        guidedScanFail(error, "Face tracking stopped unexpectedly. Please retry the scan.");
        return;
      }

      if (qualityContext && qualityCanvas && now - lastQualityAt > 500) {
        quality = guidedScanBrightness(video, qualityCanvas, qualityContext);
        lastQualityAt = now;
      }

      const faceCount = results.faceLandmarks?.length || 0;

      if (runtime.phase === "verifying") {
        drawGuidedOverlay(canvas, overlayContext, video, state, null, results);
        if (faceCount > 0) runtime.faceVerified = true;
        const waited = now - runtime.verifyStartedAt;
        if (runtime.faceVerified || waited > FACE_VERIFY_TIMEOUT_MS) {
          runtime.phase = "verified";
          if (runtime.faceVerified) {
            guidedScanStatus("Face detected. Starting the preparation briefing\u2026");
          } else {
            guidedScanStatus("I could not detect a face yet. Make sure you are well lit and inside the oval \u2014 the briefing will still guide you.");
          }
          beginPreparation(runtime);
        } else {
          guidedScanStatus(faceCount > 0
            ? "Face detected. Getting ready\u2026"
            : "Position your face inside the oval so I can see you\u2026");
        }
        return;
      }

      if (runtime.phase !== "scanning") {
        // Preparation runs here: keep the preview alive but never advance the
        // capture state machine until the briefing and countdown finish.
        drawGuidedOverlay(canvas, overlayContext, video, state, null, results);
        return;
      }

      const landmarks = faceCount ? results.faceLandmarks[0] : null;
      const blendshapes = results.faceBlendshapes?.[0] || null;
      const matrixSource = results.facialTransformationMatrixes?.[0] || null;
      const matrix = matrixSource?.data || matrixSource || null;
      const stageKind = guided.SCAN_STAGES[state.stageIndex]?.kind;

      runtime.advisory = computeAdvisory({ runtime, guided, landmarks, faceCount, quality, stageKind });

      const outcome = guided.processScanFrame(state, {
        landmarks,
        blendshapes,
        matrix,
        faceCount,
        brightness: quality.brightness,
        clippedFraction: quality.clippedFraction,
        timestamp,
        now
      });

      guidedScanRenderUI(state, outcome);
      syncVoiceForOutcome(runtime, state, outcome);
      drawGuidedOverlay(canvas, overlayContext, video, state, outcome, results);
      if (outcome.stageCaptured) guidedScanFlash();
      if (outcome.allComplete || state.complete) finishGuidedScan(state);
    };
    runtime.rafId = window.requestAnimationFrame(step);
  } catch (error) {
    guidedScanFail(error);
  }
  scanStartInProgress = false;
}

function initGuidedScanControls() {
  if (!document.getElementById("start-camera-btn")) return;

  document.getElementById("prep-start")?.addEventListener("click", () => {
    const button = document.getElementById("prep-start");
    if (button) button.disabled = true;
    handleStartClick();
  });

  document.getElementById("prep-quick-scan")?.addEventListener("click", handleQuickScanClick);
  document.getElementById("quick-scan-btn")?.addEventListener("click", handleQuickScanClick);
  document.getElementById("prep-voice-stop")?.addEventListener("click", handleStopVoiceClick);
  document.getElementById("voice-stop")?.addEventListener("click", handleStopVoiceClick);
  document.getElementById("prep-disable-voice")?.addEventListener("change", handleVoicePreferenceChange);

  document.getElementById("stage-retry")?.addEventListener("click", () => {
    const guided = guidedScanModule();
    const runtime = guidedScanRuntime;
    if (!guided || !runtime?.state) return;
    guided.retryCurrentStage(runtime.state, "user-retry");
    const stage = guided.SCAN_STAGES[runtime.state.stageIndex];
    const text = stage?.instruction || "Follow the instruction to continue.";
    setGuidedInstruction(text);
    guidedScanFeedback("Recording restarted for this step.", "info");
    guidedScanRenderUI(runtime.state, null);
    runtime.lastAnnouncedStageId = stage?.id || null;
    const coach = getVoiceCoach();
    if (coach && voiceReady && stage) coach.replayCurrent(stage.id, text);
  });

  document.getElementById("stage-skip")?.addEventListener("click", () => {
    const guided = guidedScanModule();
    const runtime = guidedScanRuntime;
    if (!guided || !runtime?.state) return;
    const confirmed = window.confirm("Skip this step? It will be recorded as skipped, not passed.");
    if (!confirmed) return;
    guided.skipCurrentStage(runtime.state, "user-skipped");
    runtime.lastAnnouncedStageId = null;
    guidedScanRenderUI(runtime.state, null);
    if (runtime.state.complete) finishGuidedScan(runtime.state);
  });

  document.getElementById("scan-retry")?.addEventListener("click", () => {
    interruptPreparation(guidedScanRuntime);
    releaseGuidedCapture();
    getVoiceCoach()?.stop();
    cancelBrowserSpeech();
    voiceReady = false;
    const container = document.getElementById("camera-container");
    const startButton = document.getElementById("start-camera-btn");
    if (container) container.hidden = true;
    if (startButton) {
      startButton.hidden = false;
      startButton.textContent = "Start Face Scan \u2192";
    }
    startCameraScan();
  });

  document.getElementById("scan-replay")?.addEventListener("click", replayCurrentInstruction);

  document.getElementById("voice-retry")?.addEventListener("click", retryVoiceGuidance);
  document.getElementById("prep-voice-retry")?.addEventListener("click", retryVoiceGuidance);

  document.getElementById("prep-cancel")?.addEventListener("click", () => {
    interruptPreparation(guidedScanRuntime);
    releaseGuidedCapture();
    getVoiceCoach()?.stop();
    window.location.href = "survey.html";
  });

  window.addEventListener("pagehide", () => {
    interruptPreparation(guidedScanRuntime);
    releaseGuidedCapture();
    getVoiceCoach()?.stop();
    cancelBrowserSpeech();
  });

  document.addEventListener("visibilitychange", () => {
    const runtime = guidedScanRuntime;
    if (document.hidden) {
      if (prepRuntime) {
        interruptPreparation(runtime);
      } else if (runtime?.running) {
        getVoiceCoach()?.stop();
        cancelBrowserSpeech();
        if (runtime.phase === "scanning") runtime.lastAnnouncedStageId = null;
      }
    } else if (runtime?.running) {
      // Resume speech after the tab regains focus unless the user stopped it
      // for this run (for example with Quick Scan).
      if (!voiceGuidanceMuted()) {
        getVoiceCoach()?.resume();
        if (runtime.phase === "scanning") runtime.lastAnnouncedStageId = null;
      }
    }
  });
}

window.addEventListener("DOMContentLoaded", () => {
  initAuth();
  initInnerNavigation();
  initSurvey();
  initResults();
  initScan();
  initVoiceDiagnostics();
  initMeasurementDiagnostics();

  const startCameraButton = document.getElementById("start-camera-btn");
  if (startCameraButton) {
    startCameraButton.textContent = "Start Face Scan \u2192";
    startCameraButton.addEventListener("click", handleStartClick);
  }
});
