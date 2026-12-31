#!/usr/bin/env node
// Validator for the Make.com Custom App "Brazil Data & Fiscal".
// Zero dependencies. Run: node make-app/validate.mjs  (exit 0 = PASS, 1 = FAIL)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const EXPECTED_BASEURL = "https://brazil-data-hub2.p.rapidapi.com";
const EXPECTED_HOST = "brazil-data-hub2.p.rapidapi.com";
// Make QA: scraping/third-party brands are an instant rejection — must be absent.
const FORBIDDEN = [/quintoandar/i, /\bgupy\b/i, /workana/i, /99\s*freelas/i, /99freelas/i];

const errors = [];
const warns = [];
const ok = [];
const fail = (m) => errors.push(m);
const warn = (m) => warns.push(m);
const pass = (m) => ok.push(m);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const rel = (p) => relative(ROOT, p);

// ---- 1. every .json parses; forbidden-brand scan on every file ----
const allFiles = walk(ROOT);
const jsonCache = {};
// Brand scan targets only the JSON artifacts Make actually imports — not the
// scanner (which holds the patterns) nor the submission README (which documents
// the exclusion by name).
for (const f of allFiles) {
  const raw = readFileSync(f, "utf8");
  if (f.endsWith(".json")) {
    for (const re of FORBIDDEN) {
      if (re.test(raw)) fail(`FORBIDDEN brand ${re} found in ${rel(f)} — Make QA would reject.`);
    }
    try { jsonCache[f] = JSON.parse(raw); pass(`valid JSON: ${rel(f)}`); }
    catch (e) { fail(`invalid JSON in ${rel(f)}: ${e.message}`); }
  }
}
const read = (p) => {
  const full = join(ROOT, p);
  if (!(full in jsonCache)) { fail(`missing/!json: ${p}`); return null; }
  return jsonCache[full];
};

// collect declared IML parameter refs from any value
function imlRefs(v, acc = new Set()) {
  if (typeof v === "string") {
    for (const m of v.matchAll(/\{\{\s*parameters\.([a-zA-Z0-9_]+)\s*\}\}/g)) acc.add(m[1]);
  } else if (Array.isArray(v)) v.forEach((x) => imlRefs(x, acc));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => imlRefs(x, acc));
  return acc;
}

// ---- 2. app.json ----
const app = read("app.json");
if (app) {
  if (app.label !== "Brazil Data & Fiscal") fail(`app.json label should be "Brazil Data & Fiscal"`);
  if (!app.countries?.includes("br")) warn(`app.json countries missing "br"`);
  else pass(`app.json metadata ok (label, countries)`);
}

// ---- 3. base.json ----
const base = read("base.json");
if (base) {
  if (base.baseUrl !== EXPECTED_BASEURL) fail(`base.json baseUrl must be ${EXPECTED_BASEURL}, got ${base.baseUrl}`);
  if (base.headers?.["X-RapidAPI-Key"] !== "{{connection.apiKey}}")
    fail(`base.json must send X-RapidAPI-Key: {{connection.apiKey}}`);
  if (base.headers?.["X-RapidAPI-Host"] !== EXPECTED_HOST)
    fail(`base.json X-RapidAPI-Host must be ${EXPECTED_HOST}`);
  const san = base.log?.sanitize || [];
  if (!san.includes("request.headers.X-RapidAPI-Key"))
    fail(`base.json log.sanitize must redact request.headers.X-RapidAPI-Key`);
  for (const code of ["400", "401", "404", "429", "502"])
    if (!base.response?.error?.[code]) fail(`base.json response.error missing readable handler for ${code}`);
  if (base.baseUrl === EXPECTED_BASEURL && san.includes("request.headers.X-RapidAPI-Key"))
    pass(`base.json ok (baseUrl, headers, sanitize, error handlers)`);
}

// ---- 4. connection.json ----
const conn = read("connection.json");
if (conn) {
  if (conn.type !== "apikey") fail(`connection.json type must be "apikey", got ${conn.type}`);
  const apiKeyParam = (conn.parameters || []).find((p) => p.name === "apiKey");
  if (!apiKeyParam) fail(`connection.json must have a parameter named "apiKey"`);
  else if (!apiKeyParam.required) fail(`connection.json apiKey must be required`);
  if (apiKeyParam && /rapidapi/i.test(apiKeyParam.label + apiKeyParam.help)) pass(`connection asks only for the X-RapidAPI-Key`);
  const cc = conn.communication;
  if (!cc?.url || !cc?.method) fail(`connection.json communication needs url + method (test endpoint)`);
  if (cc?.headers?.["X-RapidAPI-Key"] !== "{{parameters.apiKey}}")
    fail(`connection test call must send X-RapidAPI-Key: {{parameters.apiKey}}`);
  const csan = cc?.log?.sanitize || [];
  if (!csan.includes("parameters.apiKey") && !csan.includes("request.headers.X-RapidAPI-Key"))
    fail(`connection.json must sanitize the API key in logs`);
  else pass(`connection test endpoint + key sanitization ok`);
}

// ---- 5. modules ----
const manifest = read("modules.json");
const PER_MODULE = ["communication.json", "expect.json", "mappable_params.json", "interface.json"];
if (manifest) {
  if ((manifest.modules || []).length !== 9) warn(`expected 9 modules, manifest lists ${manifest.modules?.length}`);
  for (const mod of manifest.modules || []) {
    const base4 = mod.path;
    for (const fn of PER_MODULE) read(join(base4, fn)); // triggers missing check
    const comm = read(join(base4, "communication.json"));
    const expect = read(join(base4, "expect.json"));
    const mappable = read(join(base4, "mappable_params.json"));
    const iface = read(join(base4, "interface.json"));
    const tag = mod.id;

    if (comm) {
      if (!comm.url || !comm.method) fail(`[${tag}] communication needs url + method`);
      if (!comm.response || !("output" in comm.response)) fail(`[${tag}] communication.response.output missing`);
      // IML param refs must be declared in expect
      const declared = new Set((expect || []).map((p) => p.name));
      const used = imlRefs({ url: comm.url, qs: comm.qs, body: comm.body });
      for (const r of used) if (!declared.has(r)) fail(`[${tag}] communication references {{parameters.${r}}} not declared in expect.json`);
      // method sanity
      if (comm.method === "POST" && tag === "nfe-parse" && comm.headers?.["Content-Type"] !== "application/xml")
        fail(`[${tag}] POST XML must set Content-Type application/xml`);
    }
    if (expect && mappable) {
      if (JSON.stringify(expect) !== JSON.stringify(mappable))
        fail(`[${tag}] expect.json and mappable_params.json must be identical`);
    }
    if (iface) {
      if (!Array.isArray(iface) || iface.length === 0) fail(`[${tag}] interface.json must be a non-empty array`);
      else for (const fld of iface) if (!fld.name || !fld.type) fail(`[${tag}] interface field missing name/type`);
    }
    // required-in-path params must be required in expect
    if (comm && expect) {
      for (const m of String(comm.url).matchAll(/\{\{\s*parameters\.([a-zA-Z0-9_]+)\s*\}\}/g)) {
        const p = expect.find((x) => x.name === m[1]);
        if (p && !p.required) fail(`[${tag}] path param "${m[1]}" should be required`);
      }
    }
    if (comm && expect && iface) pass(`module ${tag}: 4 files, refs, interface ok`);
  }
}

// ---- report ----
console.log(`\nBrazil Data & Fiscal — Make Custom App validation`);
console.log(`  checks passed: ${ok.length}`);
if (warns.length) { console.log(`\n  WARNINGS (${warns.length}):`); warns.forEach((w) => console.log("   ⚠ " + w)); }
if (errors.length) {
  console.log(`\n  ERRORS (${errors.length}):`);
  errors.forEach((e) => console.log("   ✗ " + e));
  console.log(`\nRESULT: FAIL\n`);
  process.exit(1);
}
console.log(`\nRESULT: PASS — ${ok.length} checks, 0 errors, ${warns.length} warning(s).\n`);
process.exit(0);
