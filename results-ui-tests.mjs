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
  assert.match(html, /Experimental capture-quality indicator/);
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

test("measurement consistency uses a circular SVG progress indicator", () => {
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

test("the percentage is explicitly an experimental capture-quality indicator", () => {
  assert.match(html, /not a beauty, attractiveness, facial-symmetry, or medical score/);
  assert.match(html, /tolerances are not clinically validated/);
  assert.match(app, /Experimental landmark consistency from this scan/);
  assert.match(app, /Not attractiveness, beauty, or a medical measure/);
});

test("six facial metric cards use the required names and availability defaults", () => {
  const names = ["Eye Level", "Nose Deviation", "Mouth Parity", "Jaw Symmetry", "Brow Alignment", "Cheek Proportions"];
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
  for (const term of ["Eye Level", "Nose Deviation", "Mouth Parity", "Jaw Symmetry", "Brow Alignment", "Cheek Proportions"]) {
    assert.match(html, new RegExp(`class="glossary-term">${term}<`));
  }
  assert.match(html, /class="glossary-note"/);
});

test("renderer uses real scan data and never invents values", () => {
  assert.match(app, /scanResults\.validationStatus === "valid"/);
  assert.match(app, /Number\(scanResults\.acceptedFrameCount\) > 0/);
  assert.match(app, /scanResults\.zoneScores/);
  assert.match(app, /scanResults\.timestamp/);
  assert.match(app, /scanResults\.confidence/);
  assert.match(app, /label\.textContent = available \? `\$\{Math\.round\(value\)\}%` : "Not available"/);
  assert.match(app, /textContent = .* : "Not available"/);
});

test("renderer animates the ring and reuses the consistency bands", () => {
  assert.match(app, /function animateConsistencyRing\(/);
  assert.match(app, /strokeDashoffset/);
  assert.match(app, /Moderate measurement consistency/);
  assert.match(app, /Some readings may benefit from a steadier, evenly lit capture/);
  assert.match(app, /prefers-reduced-motion/);
});

test("inline results scripts are syntactically valid", () => {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
  assert.ok(scripts.length >= 1);
  for (const source of scripts) {
    assert.doesNotThrow(() => new Function(source));
  }
});
