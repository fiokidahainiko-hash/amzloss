/*
 * Homepage, navigation, account dashboard, SEO and entry-point tests.
 *
 * These are static contract tests plus source guards. They do not claim to be
 * a browser test and never touch the network.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const index = read("index.html");
const account = read("account.html");
const app = read("app.js");
const pwa = read("pwa-install.js");
const css = read("style-v2.css");
const sitemap = read("sitemap.xml");
const robots = read("robots.txt");
const llms = read("llms.txt");
const manifest = read("manifest.json");

const PRIVATE_PAGES = ["account.html", "survey.html", "scan.html", "results.html", "exercise.html"];

/* ------------------------------------------------------------------ */
/* Part 1: the public homepage must never require authentication        */
/* ------------------------------------------------------------------ */

test("the scan auth guard runs only on the scan page", () => {
  const start = app.indexOf("async function initScan()");
  assert.ok(start > -1, "initScan must exist");
  const guard = app.indexOf('if (!document.getElementById("complete-scan")) return;', start);
  const auth = app.indexOf("enforceScanAuthentication()", start);
  assert.ok(guard > -1, "initScan needs a scan-page guard");
  assert.ok(auth > -1, "the scan page still checks authentication");
  assert.ok(guard < auth, "the page guard must run before any auth redirect");
});

test("app.js contains no top-level redirect away from the homepage", () => {
  assert.equal(/^window\.location\.(href|replace)\s*=/m.test(app), false);
  const initAuth = app.slice(app.indexOf("function initAuth()"), app.indexOf("function applyHomeSessionState"));
  const destinations = [...initAuth.matchAll(/location\.(?:href|replace|assign)\s*=\s*["']([^"']+)["']/g)].map((match) => match[1]);
  assert.deepEqual(destinations, ["survey.html"], "only the Start Analysis click may navigate");
});

test("homepage auth wiring is scoped to the homepage", () => {
  const body = app.slice(app.indexOf("function initAuth()"), app.indexOf("async function reflectHomeSession"));
  assert.match(body, /classList\.contains\("home-page"\)/);
});

test("the homepage offers a public start action and a sign-in path", () => {
  assert.match(index, /id="start-analysis"[^>]*href="survey\.html"/);
  assert.match(index, /id="home-signin-link"[^>]*href="account\.html"/);
  assert.match(index, /id="home-dashboard-link"/);
  assert.match(index, /Continue with Google/);
});

test("session restoration changes labels instead of blocking the page", () => {
  const start = app.indexOf("async function reflectHomeSession");
  const body = app.slice(start, app.indexOf("function initHomeNavigation"));
  assert.ok(body.includes("bridge.getSession()"));
  assert.ok(body.includes("applyHomeSessionState"));
  assert.equal(/location\.(href|replace|assign)/.test(body), false);
  assert.ok(app.includes("let homeAuthBound = false;"), "auth subscription must be bound once");
});

/* ------------------------------------------------------------------ */
/* Part 2: homepage structure and content                               */
/* ------------------------------------------------------------------ */

test("the homepage has descriptive metadata and one canonical URL", () => {
  const title = index.match(/<title>([^<]+)<\/title>/)[1];
  assert.ok(title.length >= 30 && title.length <= 70, `title length ${title.length}`);
  assert.match(index, /<meta name="description" content="[^"]{80,200}">/);
  assert.match(index, /<link rel="canonical" href="https:\/\/amzloss\.com\/">/);
  assert.match(index, /<meta name="robots" content="index, follow">/);
  assert.match(index, /property="og:title"/);
  assert.match(index, /property="og:description"/);
  assert.match(index, /property="og:image"/);
  assert.match(index, /property="og:url"/);
  assert.match(index, /name="twitter:card"/);
  assert.match(index, /name="twitter:title"/);
  assert.match(index, /name="twitter:description"/);
});

test("the homepage has exactly one H1 and a logical heading hierarchy", () => {
  assert.equal((index.match(/<h1[\s>]/g) || []).length, 1);
  assert.ok((index.match(/<h2[\s>]/g) || []).length >= 6);
  assert.ok((index.match(/<h3[\s>]/g) || []).length >= 8);
  assert.match(index, /<h1 id="hero-title">/);
});

test("the homepage contains every required product section", () => {
  for (const id of ["how-it-works", "features", "personalization", "privacy", "faq"]) {
    assert.match(index, new RegExp(`id="${id}"`), `missing section ${id}`);
  }
  assert.match(index, /How Debloat works/);
  assert.match(index, /Start with your free facial analysis/);
});

test("homepage copy explains scan, personalization, history and limitations honestly", () => {
  for (const phrase of [
    "guided facial scan",
    "survey answers",
    "approved exercise library",
    "Saved scan history",
    "Progress comparison",
    "Camera frames",
    "cannot diagnose",
    "does not promise"
  ]) {
    assert.ok(index.toLowerCase().includes(phrase.toLowerCase()), `missing honest copy: ${phrase}`);
  }
  assert.match(index, /<p>No\. Debloat offers general facial wellness guidance\./);
  assert.match(index, /does not promise permanent reshaping/i);
});

test("homepage structured data is accurate and award-free", () => {
  const blocks = [...index.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1);
  const data = JSON.parse(blocks[0][1]);
  const types = data["@graph"].map((node) => node["@type"]);
  assert.ok(types.includes("WebApplication"));
  assert.ok(types.includes("Organization"));
  assert.ok(types.includes("FAQPage"));
  assert.equal(/aggregateRating|reviewRating|ratingValue/.test(blocks[0][1]), false, "no invented ratings");
});

test("every homepage image has an alt attribute", () => {
  const images = index.match(/<img\b[^>]*>/g) || [];
  assert.ok(images.length > 0);
  for (const image of images) assert.match(image, /\balt="/);
});

/* ------------------------------------------------------------------ */
/* Part 3: mobile dropdown navigation                                  */
/* ------------------------------------------------------------------ */

test("the mobile menu button is labelled and controls the menu", () => {
  assert.match(index, /id="home-menu-button"[^>]*aria-expanded="false"[^>]*aria-controls="home-mobile-menu"/);
  assert.match(index, /aria-label="Open menu"/);
  assert.match(index, /id="home-mobile-menu"[^>]*hidden/);
  assert.match(css, /body\.home-page \.home-mobile-menu\[hidden\]/);
  assert.match(css, /body\.home-page \.home-menu-button/);
});

test("the dropdown exposes every required destination", () => {
  const start = index.indexOf('id="home-mobile-menu"');
  const menu = index.slice(start, index.indexOf("</div>", index.indexOf("home-mobile-install")));
  assert.match(menu, /id="home-mobile-account"/);
  assert.match(menu, /How it works/);
  assert.match(menu, /href="docs\.html">Documentation/);
  assert.match(menu, /href="privacy\.html">Privacy/);
  assert.match(menu, /href="terms\.html">Terms/);
  assert.match(menu, /id="home-mobile-auth"/);
});

test("the menu closes on navigation, Escape, outside click and resize", () => {
  const start = app.indexOf("function initHomeNavigation");
  const body = app.slice(start, start + 2200);
  assert.match(body, /menu\.hidden = !open/);
  assert.match(body, /setAttribute\("aria-expanded"/);
  assert.match(body, /closest\("a"\)/);
  assert.match(body, /event\.key !== "Escape"/);
  assert.match(body, /button\.contains\(event\.target\)/);
  assert.match(body, /window\.innerWidth > 860/);
});

test("the mobile header is compact and cannot scroll horizontally", () => {
  assert.match(css, /@media \(max-width: 860px\)[\s\S]*?\.home-menu-button\s*\{[\s\S]*?display: inline-flex/);
  assert.match(css, /@media \(max-width: 860px\)[\s\S]*?\.home-nav-link,[\s\S]*?display: none/);
  assert.match(css, /\.home-mobile-menu[\s\S]*?left: 16px;/);
  assert.match(css, /max-height: calc\(100svh - 96px\)/);
});

test("the open dropdown paints above the hero content on the home page", () => {
  // .site-nav and .hero-content both use z-index 2, so the later hero content
  // painted over the dropdown until the header got its own higher stacking
  // context. Keep the header above the hero and the panel opaque.
  const navRule = css.match(/body\.home-page \.site-nav\s*\{([^}]*)\}/);
  assert.ok(navRule, "home page nav rule must exist");
  const navZ = Number((navRule[1].match(/z-index:\s*(\d+)/) || [])[1]);
  assert.ok(navZ > 2, `home page nav z-index must beat the hero content, got ${navZ}`);

  const menuRule = css.match(/body\.home-page \.home-mobile-menu\s*\{([^}]*)\}/);
  assert.ok(menuRule, "mobile menu rule must exist");
  assert.match(menuRule[1], /background:\s*linear-gradient/);
});

/* ------------------------------------------------------------------ */
/* Part 4: account dashboard organisation                              */
/* ------------------------------------------------------------------ */

test("the dashboard is split into overview, routines, history and settings", () => {
  for (const id of ["overview-title", "routines-title", "history-title", "settings-title"]) {
    assert.match(account, new RegExp(`id="${id}"`));
  }
  assert.match(account, /<h2 id="overview-title">Overview<\/h2>/);
  assert.match(account, /<h2 id="routines-title">Saved Routines<\/h2>/);
  assert.match(account, /<h2 id="history-title">Scan History<\/h2>/);
  assert.match(account, /<h2 id="settings-title">Account settings<\/h2>/);
});

test("the dashboard has a prominent scan action and two sign-out controls", () => {
  assert.match(account, /id="scan-again"[^>]*href="survey\.html"[^>]*>Take another scan/);
  assert.equal((account.match(/data-signout/g) || []).length, 2);
  assert.match(read("account.js"), /querySelectorAll\("\[data-signout\]"\)/);
});

test("saved routines show an honest empty state and only render stored snapshots", () => {
  assert.match(account, /id="routines-empty"/);
  assert.match(account, /id="routines-list"/);
  assert.match(account, /No saved routines yet/);
  assert.match(account, /routines are never regenerated/i);
  assert.match(account, /Opening a saved routine shows the exact snapshot stored at scan time/);
  const js = read("account.js");
  assert.match(js, /function renderSavedRoutines/);
  assert.match(js, /row\.routine_snapshot/);
  assert.match(js, /renderStoredReport/);
  assert.match(js, /No values were recalculated/);
});

test("overview exposes count, latest scan, latest date, measurement version and cloud status", () => {
  for (const id of ["stat-total", "stat-latest", "stat-date", "stat-versions", "stat-cloud"]) {
    assert.match(account, new RegExp(`id="${id}"`));
  }
  const js = read("account.js");
  assert.match(js, /\$\("stat-date"\)/);
  assert.match(js, /measurement_version/);
});

test("existing history, export, import and deletion controls are preserved", () => {
  for (const id of ["history-list", "compare-btn", "export-all", "import-local", "delete-account", "cloud-consent"]) {
    assert.match(account, new RegExp(`id="${id}"`));
  }
  const js = read("account.js");
  assert.match(js, /exportAll/);
  assert.match(js, /importLocal/);
  assert.match(js, /handleDeleteAccount/);
});

/* ------------------------------------------------------------------ */
/* Part 5 and 6: install buttons, private pages, sitemap, llms.txt      */
/* ------------------------------------------------------------------ */

test("homepage and account install buttons share the wired module", () => {
  assert.match(index, /data-debloat-install/);
  assert.match(account, /data-debloat-install/);
  assert.match(pwa, /function bindInstallButton/);
  assert.match(pwa, /button\.addEventListener\("click"/);
  assert.match(index, /__debloatDeferredInstallPrompt/);
  assert.match(pwa, /__debloatDeferredInstallPrompt/);
});

test("private pages stay out of search results", () => {
  for (const page of PRIVATE_PAGES) {
    const html = read(page);
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/, `${page} must be noindex`);
    assert.equal(sitemap.includes(`/${page}`), false, `${page} must not be in the sitemap`);
    assert.match(robots, new RegExp(`Disallow: /${page.replace(".", "\\.")}`), `${page} must be disallowed`);
  }
});

test("public pages are still indexable and listed", () => {
  assert.equal(/name="robots" content="noindex/.test(index), false);
  for (const page of ["docs.html", "privacy.html", "terms.html"]) {
    assert.match(sitemap, new RegExp(`<loc>https://amzloss\\.com/${page.replace(".", "\\.")}</loc>`));
    assert.equal(/name="robots" content="noindex/.test(read(page)), false);
  }
  assert.match(sitemap, /<loc>https:\/\/amzloss\.com\/<\/loc>/);
});

test("llms.txt now describes Debloat, not the Amazon affiliate site", () => {
  assert.match(llms, /^# Debloat/m);
  assert.match(llms, /facial wellness/i);
  assert.equal(/Amazon Associates|affiliate|Paystack|earnings audit/i.test(llms), false);
});

test("the manifest still uses Debloat branding", () => {
  const data = JSON.parse(manifest);
  assert.equal(data.short_name, "Debloat");
  assert.match(data.name, /Debloat/);
  assert.equal(data.start_url, "/index.html");
});

test("the service worker cache version was bumped for the new assets", () => {
  assert.match(read("sw.js"), /debloat-v20/);
});
