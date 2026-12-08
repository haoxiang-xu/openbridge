#!/usr/bin/env node
/*
 * Generates THIRD_PARTY_NOTICES.txt — the third-party attribution bundle that
 * ships inside the OpenBridge installer: the licenses and copyright notices of
 * the production npm dependency graph bundled into the React build/.
 *
 * Usage:
 *   node scripts/generate-third-party-notices.cjs            # generate + warn
 *   node scripts/generate-third-party-notices.cjs --check    # release gate: exit 1 on any problem
 *
 * license-checker is invoked at build time only and is NOT added to the
 * dependency tree.
 */
const path = require("path");
const fs = require("fs");
const { execSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const OUT = path.join(root, "THIRD_PARTY_NOTICES.txt");
const CHECK = process.argv.includes("--check");

// First-party code is covered by our own LICENSE/NOTICE.
const SELF_NAME = require(path.join(root, "package.json")).name;
const FIRST_PARTY_NODE = [SELF_NAME];

// Copyleft components additionally get a written offer naming their upstream
// source (LGPL/GPL §4/§6). A copyleft component NOT registered here fails the
// --check gate, so a new one cannot ship without a source offer.
const COPYLEFT_LICENSE_RE = /\b(?:[al]?gpl|mpl|epl|cddl|eupl)(?:v?\d+(?:\.\d+)*)?\b/i;

const COPYLEFT_SOURCE_OFFERS = {
  "axe-core": "https://github.com/dequelabs/axe-core",
  "harmony-reflect": "https://github.com/tvcutsem/harmony-reflect",
  "node-forge": "https://github.com/digitalbazaar/forge",
};

function buildSourceOffer(name, version, url) {
  return [
    "Written offer (copyleft source availability — LGPL/GPL §4/§6):",
    `  ${name} ${version} is copyleft-licensed. Its complete corresponding source`,
    `  code, and the full license terms (including any base license incorporated by`,
    `  reference), are available from ${url}. You have the right to obtain that`,
    `  source, to modify this component, and to relink or replace it within OpenBridge.`,
    "  If that URL becomes unavailable, contact the OpenBridge maintainers to obtain the source.",
  ].join("\n");
}

function resolveSourceOffer(ecosystem, name, version, license) {
  if (!COPYLEFT_LICENSE_RE.test(String(license || ""))) return "";
  const url = COPYLEFT_SOURCE_OFFERS[name];
  if (!url) {
    problems.push(
      `[${ecosystem}] ${name}@${version}: copyleft license "${license}" has no registered upstream source offer ` +
        "(add it to COPYLEFT_SOURCE_OFFERS for LGPL/GPL §4/§6 compliance)",
    );
    return "";
  }
  return buildSourceOffer(name, version, url);
}

const problems = [];
const SEP = "=".repeat(78);

function header() {
  return [
    "OpenBridge — THIRD-PARTY SOFTWARE NOTICES AND INFORMATION",
    "",
    "This file aggregates the licenses and copyright notices of the third-party",
    "software redistributed inside the OpenBridge application. It is generated at",
    "build time by scripts/generate-third-party-notices.cjs and is not edited by hand.",
    "",
    "OpenBridge itself is licensed under Apache-2.0 (see LICENSE and NOTICE).",
    "",
    "Copyleft components (e.g. LGPL/GPL) additionally carry a written offer naming",
    "their upstream source, so you can obtain, modify, and replace them (LGPL/GPL",
    '§4/§6). Look for "Written offer" beneath the relevant package below.',
    "",
    SEP,
    "",
  ].join("\n");
}

function collectNode() {
  console.log("[node] running license-checker over the production graph");
  let data;
  try {
    const raw = execSync("npx --yes license-checker --production --json", {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    });
    data = JSON.parse(raw);
  } catch (e) {
    problems.push(`[node] license-checker failed: ${e.message}`);
    return [];
  }
  const pkgs = [];
  for (const [id, info] of Object.entries(data)) {
    const name = id.slice(0, id.lastIndexOf("@"));
    if (FIRST_PARTY_NODE.includes(name)) continue;
    const license = String(info.licenses || "UNKNOWN");
    if (!info.licenses || /unknown|unlicensed/i.test(license)) {
      problems.push(`[node] ${id}: unresolved license "${license}"`);
    }
    let text = "";
    if (info.licenseFile && fs.existsSync(info.licenseFile)) {
      try {
        text = fs.readFileSync(info.licenseFile, "utf8").trim();
      } catch {
        /* best-effort */
      }
    }
    const version = id.slice(id.lastIndexOf("@") + 1);
    const sourceOffer = resolveSourceOffer("node", name, version, license);
    pkgs.push({
      id,
      license,
      publisher: info.publisher || "",
      text,
      sourceOffer,
    });
  }
  console.log(`  OK: ${pkgs.length} npm packages`);
  return pkgs;
}

function renderSection(title, pkgs) {
  const lines = [SEP, title, SEP, ""];
  for (const p of pkgs.sort((a, b) => a.id.localeCompare(b.id))) {
    lines.push(`--- ${p.id} ---`);
    lines.push(`License: ${p.license}`);
    if (p.publisher) lines.push(`Publisher: ${p.publisher}`);
    if (p.source) lines.push(`Source: ${p.source}`);
    if (p.sourceOffer) {
      lines.push("");
      lines.push(p.sourceOffer);
    }
    if (p.text) {
      lines.push("");
      lines.push(p.text);
    }
    lines.push("");
  }
  return lines.join("\n");
}

// Vendored assets: the chat room's emoji pictures (public/emoji/fluent3d/),
// resized from the 3D set by scripts/fluent-emoji/build_fluent_emoji.py.
function collectVendored() {
  const entries = [];
  const fluentLicense = path.join(root, "public", "emoji", "fluent3d", "LICENSE.txt");
  const fluentIndex = path.join(root, "src", "COMPONENTs", "emoji", "fluent_emoji_index.json");
  if (!fs.existsSync(fluentLicense) || !fs.existsSync(fluentIndex)) {
    problems.push("[vendored] fluentui-emoji license or index is missing");
  } else {
    entries.push({
      id: JSON.parse(fs.readFileSync(fluentIndex, "utf8")).source,
      license: "MIT",
      publisher: "Microsoft Corporation",
      text: fs.readFileSync(fluentLicense, "utf8").trim(),
      sourceOffer: "",
    });
  }
  return entries;
}

function main() {
  const node = collectNode();
  const vendored = collectVendored();
  const body =
    header() +
    renderSection(`NPM PACKAGES (${node.length})`, node) +
    "\n" +
    renderSection(`VENDORED ASSETS (${vendored.length})`, vendored);

  fs.writeFileSync(OUT, body, "utf8");
  console.log(`\nWrote ${path.relative(root, OUT)} (${node.length + vendored.length} packages)`);

  if (problems.length) {
    console.error(`\n${problems.length} license problem(s):`);
    for (const p of problems) console.error("  FAIL:", p);
    if (CHECK) {
      console.error("\nLicense gate FAILED — not safe to publish.");
      process.exit(1);
    }
    console.warn("\n(warnings only; run with --check to enforce as a release gate)");
  } else {
    console.log("\nLicense gate PASSED.");
  }
}

module.exports = {
  COPYLEFT_LICENSE_RE,
  COPYLEFT_SOURCE_OFFERS,
  buildSourceOffer,
  resolveSourceOffer,
  renderSection,
  collectVendored,
  problems,
};

if (require.main === module) {
  main();
}
