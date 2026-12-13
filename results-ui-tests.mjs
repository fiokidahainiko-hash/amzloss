import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const html = read("results.html");
const app = read("app.js");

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
