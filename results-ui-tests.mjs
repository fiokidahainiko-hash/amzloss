import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const html = read("results.html");
const app = read("app.js");

function createReportHarness() {
  const elements = new Map();
  const makeElement = (id) => ({
    id,
    hidden: false,
    textContent: "",
    innerHTML: "",
    className: "",
    title: "",
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    appendChild() {}
  });
  const document = {
    body: makeElement("body"),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement(tag) { return makeElement(tag); },
    addEventListener() {}
  };
  const values = new Map();
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error() {} },
    document,
    localStorage: {
      getItem: (key) => (values.has(key) ? values.get(key) : null),
      setItem: (key, value) => values.set(String(key), String(value)),
      removeItem: (key) => values.delete(key)
    },
    navigator: { userAgent: "node-test" },
    location: { href: "https://amzloss.com/results.html", pathname: "/results.html", search: "", hash: "", hostname: "amzloss.com" },
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (callback) => { callback(); return 1; },
    cancelAnimationFrame() {},
    setTimeout: (callback) => { callback(); return 0; },
    clearTimeout() {},
    setInterval,
    clearInterval,
    performance: { now: () => 0 },
    Date,
    Promise
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.dispatchEvent = () => true;
  const context = createContext(sandbox);
  runInContext(app, context);
  return { sandbox, document, elements, report: sandbox.DebloatReport };
}

function reportSnapshot(overrides = {}) {
  return {
    timestamp: "2026-12-15T10:00:00.000Z",
    measurementVersion: "3.1.0",
    validationStatus: "valid",
    acceptedFrameCount: 24,
    faceShape: "longer",
    faceShapeConfidence: "low",
    ratios: { jawToCheekWidth: 0.71 },
    asymmetry: {
      zonePercent: { eyes: 1, nose: 2.5, mouth: 5, jaw: 6, cheeks: 0.2 },
      medianPercent: 2.5
    },
    repeatability: {
      level: "repeatable",
      label: "Repeatable",
      severity: 1,
      landmarkDeviation: 0.01,
      poseDeviation: 2,
      ratioDeviation: 0.02
    },
    ...overrides
  };
}

function reportRoutine(overrides = {}) {
  return {
    programTitle: "Stored routine",
    summary: "A stored routine.",
    durationDays: 1,
    selectedReason: "Based on your answers.",
    safetyNotes: ["Move gently."],
    evidenceNote: "Wellness only.",
    days: [{
      dayNumber: 1,
      focus: "Lymphatic flow",
      duration: "5 minutes",
      exercises: [{
        exerciseId: "jaw-release",
        name: "Jaw release",
        purpose: "Gentle jaw practice.",
        durationSeconds: 60,
        evidence: "general self-care",
        difficulty: "gentle"
      }]
    }],
    ...overrides
  };
}

test("report header presents the analysis title, subtitle, date and quality", () => {
  assert.match(html, /Facial Analysis Report/);
  assert.match(html, /A geometric read of your latest scan/);
  assert.match(html, /id="report-scan-date"/);
  assert.match(html, /id="report-scan-quality"/);
  assert.match(html, /Frontal capture repeatability/);
});

test("legacy symmetry score bar and harmony markup are gone", () => {
  assert.equal(/ui-symmetry/.test(html), false, "the old symmetry heading must be removed");
  assert.equal(/class="harmony-report"/.test(html), false, "the old harmony wrapper must be removed");
  assert.equal(/class="score-circle"/.test(html), false, "the old score circle must be removed");
  assert.equal(/Symmetry:\s*<span/.test(html), false, "do not label the overall value as symmetry");
  assert.equal(/Your Facial Harmony Report/.test(html), false);
  // The old orange conic-gradient bar is no longer produced by the renderer.
  assert.equal(/conic-gradient\(#ffa500/.test(app), false);
});

test("repeatability uses a circular SVG progress indicator", () => {
  assert.match(html, /id="overall-ring"/);
  assert.match(html, /class="ring-track"/);
  assert.match(html, /class="ring-progress"/);
  assert.match(html, /id="ring-gradient"/);
  assert.match(html, /stop-color="#00e5ff"/);
  assert.match(html, /stop-color="#b829ff"/);
  assert.match(html, /id="overall-score-val"/);
  assert.match(html, /id="overall-verdict-text"/);
  assert.match(html, /id="overall-verdict-desc"/);
  assert.match(html, /stroke-dashoffset/);
  assert.match(html, /stroke-dasharray/);
});

test("repeatability is explicit about what it does and does not measure", () => {
  assert.match(html, /not a beauty or medical score/);
  assert.match(html, /within-session agreement, not long-term repeatability or scientific accuracy/);
  assert.match(html, /first and last frontal captures of this same scan/);
  assert.match(app, /Smaller means the paired landmarks were more level in this capture/);
  assert.match(app, /not attractiveness, beauty, or a medical measure/);
  assert.equal(/tolerances are not clinically validated/.test(html), false, "the old tolerance-scored indicator is gone");
});

test("six facial metric cards use the required names and availability defaults", () => {
  const names = ["Eye Level", "Nose Deviation", "Mouth Parity", "Jaw Landmark Deviation", "Brow Alignment", "Cheek Landmark Deviation"];
  let previous = -1;
  for (const name of names) {
    const index = html.indexOf(`>${name}<`);
    assert.ok(index > previous, `${name} must appear in order`);
    previous = index;
  }
  for (const zone of ["eyes", "nose", "mouth", "jaw", "brows", "cheeks"]) {
    assert.match(html, new RegExp(`id="val-${zone}"`));
    assert.match(html, new RegExp(`id="badge-${zone}"`));
    assert.match(html, new RegExp(`id="bar-${zone}"`));
  }
  assert.match(html, /id="val-eyes">Not available</);
  assert.match(html, /id="badge-nose">Not available</);
});

test("metrics grid is responsive: three, two, then one column", () => {
  assert.match(html, /\.metrics-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3/);
  assert.match(html, /@media \(max-width:\s*900px\)[\s\S]*?\.metrics-grid[^{]*\{[^}]*repeat\(2/);
  assert.match(html, /@media \(max-width:\s*640px\)[\s\S]*?\.metrics-grid[^{]*\{[^}]*1fr/);
});

test("glossary is an expandable set of compact definition cards", () => {
  assert.match(html, /<details class="glossary" open>/);
  for (const term of ["Eye Level", "Nose Deviation", "Mouth Parity", "Jaw Landmark Deviation", "Brow Alignment", "Cheek Landmark Deviation"]) {
    assert.match(html, new RegExp(`class="glossary-term">${term}<`));
  }
  assert.match(html, /class="glossary-note"/);
});

test("renderer uses only supported stored measurements and never invents values", () => {
  assert.match(app, /scanResults\.validationStatus === "valid"/);
  assert.match(app, /Number\(scanResults\.acceptedFrameCount\) > 0/);
  assert.match(app, /EXPECTED_MEASUREMENT_VERSION/);
  assert.match(app, /scanResults\.ratios\?\.jawToCheekWidth/);
  assert.match(app, /scanResults\.asymmetry\?\.zonePercent/);
  assert.match(app, /scanResults\.repeatability/);
  assert.match(app, /scanResults\.timestamp/);
  assert.match(app, /"Not available"/);
});

test("fabricated zone scores, AI scores and numeric bands are gone", () => {
  assert.equal(/zoneAnalysis/.test(app), false, "no AI zone-score schema");
  assert.equal(/zoneScores/.test(app), false, "no stored 0-100 zone scores");
  assert.equal(/symmetryScore/.test(app), false, "no manufactured symmetry percentage");
  assert.equal(/asymmetryScore/.test(app), false, "no inverted symmetry percentage");
  assert.equal(/0&ndash;49|50&ndash;74|75&ndash;89|90&ndash;100/.test(html), false, "numeric bands are replaced by qualitative levels");
});

test("renderer animates the qualitative repeatability ring", () => {
  assert.match(app, /function animateRepeatabilityRing\(/);
  assert.match(app, /strokeDashoffset/);
  assert.match(app, /REPEATABILITY_LABELS/);
  assert.match(app, /Repeatable/);
  assert.match(app, /Variable/);
  assert.match(app, /prefers-reduced-motion/);
});

test("inline results scripts are syntactically valid", () => {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
  assert.ok(scripts.length >= 1);
  for (const source of scripts) {
    assert.doesNotThrow(() => new Function(source));
  }
});

test("results page restores the premium Harmony Summary and Balance Score metric markup", () => {
  assert.match(html, /Harmony Summary/);
  assert.match(html, /id="ui-face-shape"/);
  assert.match(html, /id="ui-jawline-score"/);
  assert.match(html, /id="ui-asymmetry-score"/);
  assert.match(html, /id="harmony-overall-ring"/);
  assert.match(html, /id="harmony-overall-score"/);
  for (const zone of ["eyes", "nose", "mouth", "jaw", "brows", "cheeks"]) {
    assert.match(html, new RegExp(`id="raw-${zone}"`));
  }
  assert.match(html, /Balance Score/);
  assert.match(html, /Raw deviation:/);
  assert.match(app, /of cheek width \(lower is better\)/);
  assert.match(html, /id="overall-level"/);
  assert.match(html, /retake-scan-link[^>]*hidden[^>]*>Retake Scan for Higher Accuracy/);
  assert.match(app, /retakeLink\.hidden = repeatabilityLevel !== "variable"/);
  assert.match(app, /repeatabilityAgreementScore/);
});

test("Balance Scores are derived transparently from raw deviations with honest badges", () => {
  const { report } = createReportHarness();
  assert.ok(report && typeof report.balanceScoreFromDeviation === "function");
  const cases = [
    [0, 100, "Excellent", "excellent"],
    [1, 90, "Excellent", "excellent"],
    [1.1, 89, "Good", "good"],
    [2.5, 75, "Good", "good"],
    [2.6, 74, "Fair", "fair"],
    [5, 50, "Fair", "fair"],
    [5.1, 49, "Needs Work", "needs-work"],
    [10, 0, "Needs Work", "needs-work"],
    [12, 0, "Needs Work", "needs-work"],
    [null, null, "Not available", "not-available"],
    [undefined, null, "Not available", "not-available"]
  ];
  for (const [raw, expectedScore, expectedLabel, expectedClass] of cases) {
    const score = report.balanceScoreFromDeviation(raw);
    assert.equal(score, expectedScore, `raw ${raw}`);
    assert.equal(report.balanceBadgeLabel(score), expectedLabel, `raw ${raw} badge`);
    assert.equal(report.balanceBadgeClass(score), expectedClass, `raw ${raw} class`);
  }
  assert.equal(report.balanceScoreFromDeviation(Number.NaN), null);
});

test("repeatability agreement score is numeric from stored severity and keeps honest level wording", () => {
  const { report } = createReportHarness();
  assert.equal(report.repeatabilityAgreementScore({ level: "repeatable", severity: 1 }), 100);
  assert.equal(report.repeatabilityAgreementScore({ level: "repeatable", severity: 0.5 }), 100);
  assert.equal(report.repeatabilityAgreementScore({ level: "moderate", severity: 2 }), 50);
  assert.equal(report.repeatabilityAgreementScore({ level: "variable", severity: 4 }), 25);
  assert.equal(report.repeatabilityAgreementScore({ available: false, severity: 1 }), null);
  assert.equal(
    report.repeatabilityAgreementScore({
      level: "moderate",
      landmarkDeviation: 0.011,
      poseDeviation: 2.25,
      ratioDeviation: 0.03
    }),
    100
  );
  assert.equal(
    report.repeatabilityAgreementScore({
      level: "variable",
      landmarkDeviation: 0.04,
      poseDeviation: 4,
      ratioDeviation: 0.02,
      thresholds: { landmarkDeviation: 0.02, poseDeviation: 4, ratioDeviation: 0.05 }
    }),
    50
  );
  assert.equal(report.normalizeRepeatabilityLevel({ label: "Repeatable" }), "repeatable");
  assert.equal(report.normalizeRepeatabilityLevel({ label: "Moderately repeatable" }), "moderate");
  assert.equal(report.normalizeRepeatabilityLevel({ label: "Variable" }), "variable");
  assert.equal(report.normalizeRepeatabilityLevel({ label: "good", level: "good" }), "repeatable");
  assert.equal(report.normalizeRepeatabilityLevel(null), "unavailable");
});

test("live results show each metric Balance Score, badge, filled bar and honest raw deviation", () => {
  const { report, elements } = createReportHarness();
  report.renderAnalysisScorecard(null, { scanResults: reportSnapshot() });
  assert.equal(elements.get("val-eyes").textContent, "90%");
  assert.equal(elements.get("badge-eyes").textContent, "Excellent");
  assert.equal(elements.get("bar-eyes").style.width, "90%");
  assert.equal(elements.get("raw-eyes").textContent, "Raw deviation: 1.00% of cheek width (lower is better)");
  assert.equal(elements.get("val-nose").textContent, "75%");
  assert.equal(elements.get("badge-nose").textContent, "Good");
  assert.equal(elements.get("raw-nose").textContent, "Raw deviation: 2.50% of cheek width (lower is better)");
  assert.equal(elements.get("val-mouth").textContent, "50%");
  assert.equal(elements.get("badge-mouth").textContent, "Fair");
  assert.equal(elements.get("val-jaw").textContent, "40%");
  assert.equal(elements.get("badge-jaw").textContent, "Needs Work");
  assert.equal(elements.get("val-cheeks").textContent, "98%");
  assert.equal(elements.get("badge-cheeks").textContent, "Excellent");
  assert.equal(elements.get("val-brows").textContent, "Not available");
  assert.equal(elements.get("badge-brows").textContent, "Not available");
  assert.equal(elements.get("raw-brows").textContent, "Raw deviation: Not available");

  assert.equal(elements.get("ui-face-shape").textContent, "longer · heuristic tendency");
  assert.equal(elements.get("ui-jawline-score").textContent, "40%");
  assert.equal(elements.get("ui-asymmetry-score").textContent, "75%");
  assert.equal(elements.get("harmony-overall-score").textContent, "71%");
  assert.equal(elements.get("harmony-overall-ring").style.strokeDashoffset !== undefined, true);

  assert.equal(elements.get("overall-score-val").textContent, "100%");
  assert.equal(elements.get("overall-level").textContent, "Repeatable");
  assert.equal(elements.get("retake-scan-link").hidden, true);
});

test("repeatability ring shows the numeric score, Variable wording and retake link only when Variable", () => {
  const { report, elements } = createReportHarness();
  report.renderAnalysisScorecard(null, {
    scanResults: reportSnapshot({ repeatability: { level: "variable", label: "Variable", severity: 4 } })
  });
  assert.equal(elements.get("overall-score-val").textContent, "25%");
  assert.equal(elements.get("overall-level").textContent, "Variable");
  assert.equal(elements.get("overall-verdict-text").textContent, "Variable frontal captures");
  assert.equal(elements.get("retake-scan-link").hidden, false);

  report.renderAnalysisScorecard(null, {
    scanResults: reportSnapshot({ repeatability: { level: "moderate", label: "Moderate", severity: 2 } })
  });
  assert.equal(elements.get("overall-score-val").textContent, "50%");
  assert.equal(elements.get("overall-level").textContent, "Moderate");
  assert.equal(elements.get("retake-scan-link").hidden, true);
});

test("stored scans render snapshot values without recalculation and label missing values honestly", () => {
  const { report, elements } = createReportHarness();
  const stored = reportSnapshot({
    measurementVersion: "2.0.0",
    timestamp: "2025-01-02T00:00:00.000Z",
    ratios: {},
    asymmetry: { zonePercent: { eyes: 1, jaw: 6 }, medianPercent: 2.5 },
    repeatability: { level: "variable", label: "Variable", severity: 4 }
  });
  report.renderAnalysisScorecard(null, {
    mode: "stored",
    scanResults: stored,
    meta: {
      timestamp: stored.timestamp,
      measurementVersion: "2.0.0",
      validationStatus: "valid",
      acceptedFrameCount: 24,
      repeatability: stored.repeatability
    }
  });
  assert.equal(elements.get("report-scan-version").textContent, "Measurement v2.0.0");
  assert.equal(elements.get("val-eyes").textContent, "90%");
  assert.equal(elements.get("raw-eyes").textContent, "Raw deviation: 1.00% of cheek width (lower is better)");
  assert.equal(elements.get("val-jaw").textContent, "40%");
  assert.equal(elements.get("val-nose").textContent, "Not available in this scan");
  assert.equal(elements.get("badge-nose").textContent, "Not available in this scan");
  assert.equal(elements.get("raw-nose").textContent, "Raw deviation: Not available in this scan");
  assert.equal(elements.get("ui-jawline").textContent, "Not available in this scan");
  assert.equal(elements.get("overall-score-val").textContent, "25%");
  assert.equal(elements.get("overall-level").textContent, "Variable");
  assert.equal(elements.get("retake-scan-link").hidden, false);

  report.renderAnalysisScorecard(null, {
    mode: "stored",
    scanResults: { measurementVersion: "2.0.0" },
    meta: { validationStatus: "invalid" }
  });
  assert.equal(elements.get("val-eyes").textContent, "Not available in this scan");
  assert.equal(elements.get("badge-eyes").textContent, "Not available in this scan");
  assert.equal(elements.get("raw-eyes").textContent, "Raw deviation: Not available in this scan");
  assert.equal(elements.get("harmony-overall-score").textContent, "--");
  assert.equal(elements.get("overall-verdict-text").textContent, "Not available in this scan");
});

test("stored report renders snapshot routine with UTF-8 punctuation and never regenerates", () => {
  const { report, document } = createReportHarness();
  const markup = report.buildStoredReportMarkup({ routineSnapshot: reportRoutine() });
  assert.match(markup, /Harmony Summary/);
  assert.match(markup, /Saved Routine/);
  assert.match(markup, /5 minutes · 1 exercise\(s\)/);
  assert.match(markup, /Start this routine →/);
  assert.match(markup, /general self-care · difficulty: gentle/);
  assert.match(markup, /Not available in this scan/);
  assert.equal(/ â€|Ã.|Â·|â†/.test(markup), false);
  assert.equal(/ \? /.test(markup), false);

  const noRoutine = report.buildStoredReportMarkup({ routineSnapshot: null });
  assert.match(noRoutine, /No routine snapshot was saved with this scan/);

  const root = document.createElement("div");
  root.id = "detail-body";
  const rendered = report.renderStoredReport({
    root,
    snapshot: reportSnapshot(),
    routineSnapshot: reportRoutine(),
    meta: {
      timestamp: "2026-12-15T10:00:00.000Z",
      measurementVersion: "3.1.0",
      validationStatus: "valid",
      acceptedFrameCount: 24
    }
  });
  assert.equal(rendered, true);
  assert.match(root.innerHTML, /Saved Routine/);
  assert.match(root.innerHTML, /5 minutes · 1 exercise\(s\)/);
  assert.equal(/generateRoutine|DebloatAIContract/.test(root.innerHTML), false);
});

test("visible routine text uses UTF-8 symbols with no mojibake", () => {
  for (const [name, source] of [
    ["results.html", html],
    ["app.js", app],
    ["account.html", read("account.html")],
    ["account.js", read("account.js")]
  ]) {
    assert.equal(/â€|Ã.|Â·|â†/.test(source), false, `${name} must not contain mojibake`);
  }
  assert.match(app, /· difficulty:/);
  assert.match(app, /Start this routine →/);
  assert.equal(/5 minutes \? 4 exercise/.test(app + html), false);
  assert.match(html, /Retake Scan for Higher Accuracy/);
});
