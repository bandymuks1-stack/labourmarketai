#!/usr/bin/env node
/**
 * APP LINKS / UNIVERSAL LINKS — proof of the SERVED half (F-4).
 *
 * Fetches the two association documents from an origin and checks them
 * against what the app claims:
 *   - /.well-known/assetlinks.json   → one or more certificates, our
 *                                      package, SHA-256 fingerprints well-formed
 *   - /.well-known/apple-app-site-association
 *                                    → our bundle id under a Team ID, and the
 *                                      claimed components equal the app's
 *                                      route table (NATIVE_APP_PATHS), exact
 *                                      paths only
 * Both documents answer 404 until the owner sets ANDROID_CERT_FINGERPRINTS /
 * APPLE_TEAM_ID on the deploy (app-association.ts); this script says so by
 * name rather than failing opaquely. It proves what the host SERVES; whether a
 * phone trusts it also needs the signed build's certificate (Android) and the
 * Team ID's signature (iOS), which are the owner's — that half is the device
 * walk (REAL_DEVICE_TEST_PLAN §2, D13).
 *
 * Usage: node .github/scripts/app-links-proof.mjs https://labourmarket.ai
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const origin = (process.argv[2] ?? "https://labourmarket.ai").replace(/\/$/, "");

const assoc = readFileSync(join(ROOT, "apps/web/lib/mobile/app-association.ts"), "utf8");
// The workflow uses plain Node 20 without a TypeScript loader. Read the one
// exported literal (including its optional trailing comma), never a comment.
const table = /^export const NATIVE_APP_PATHS\b[^=\r\n]*=\s*(\[[\s\S]*?\]);/m.exec(assoc);
if (!table) throw new Error("Missing NATIVE_APP_PATHS declaration");
const paths = JSON.parse(table[1].replace(/,\s*\]$/, "]"));
if (!Array.isArray(paths) || !paths.length || !paths.every((p) => typeof p === "string" && p.startsWith("/"))) {
  throw new Error("Invalid NATIVE_APP_PATHS");
}
const bundleId = /IOS_BUNDLE_ID = "([^"]+)"/.exec(assoc)[1];
const packageName = /ANDROID_PACKAGE = "([^"]+)"/.exec(assoc)[1];
const FP = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;
const TEAM = /^[A-Z0-9]{10}$/;
const isJson = (type) => type.split(";")[0].trim().toLowerCase() === "application/json";

let failures = 0;
const fail = (m) => { failures += 1; console.error(`FAIL  ${m}`); };
const pass = (m) => console.log(`PASS  ${m}`);

async function fetchDoc(path) {
  const res = await fetch(`${origin}${path}`, { redirect: "manual" });
  const text = await res.text();
  return { status: res.status, type: res.headers.get("content-type") ?? "", text };
}

const al = await fetchDoc("/.well-known/assetlinks.json");
if (al.status === 404) {
  console.log("INFO  assetlinks.json answers 404: check ANDROID_CERT_FINGERPRINTS (owner gate O2)");
} else if (al.status !== 200) {
  fail(`assetlinks.json answered HTTP ${al.status}`);
} else {
  try {
    if (!isJson(al.type)) fail("assetlinks.json requires application/json");
    const doc = JSON.parse(al.text);
    if (!Array.isArray(doc) || doc.length === 0) fail("assetlinks.json is not a non-empty array");
    for (const st of Array.isArray(doc) ? doc : []) {
      if (st.target?.namespace !== "android_app") fail("statement namespace is not android_app");
      if (st.target?.package_name !== packageName) fail(`package_name ${st.target?.package_name} ≠ ${packageName}`);
      if (!Array.isArray(st.relation) || !st.relation.includes("delegate_permission/common.handle_all_urls")) fail("relation lacks handle_all_urls");
      // The app claims static paths. A dynamic rule can exclude one of them.
      if ("relation_extensions" in st) fail("unexpected Android relation extensions");
      const fingerprints = st.target?.sha256_cert_fingerprints;
      if (!Array.isArray(fingerprints) || !fingerprints.length || fingerprints.some((f) => typeof f !== "string" || !FP.test(f))) {
        fail("missing or malformed certificate fingerprints");
      }
    }
    if (failures === 0) pass(`assetlinks.json: ${doc.length} statement(s) for ${packageName}, fingerprints well-formed`);
  } catch { fail("assetlinks.json is not a valid association document"); }
}

const aasa = await fetchDoc("/.well-known/apple-app-site-association");
if (aasa.status === 404) {
  console.log("INFO  apple-app-site-association answers 404: check APPLE_TEAM_ID (owner gate O3)");
} else if (aasa.status !== 200) {
  fail(`apple-app-site-association answered HTTP ${aasa.status}`);
} else {
  const previousFailures = failures;
  try {
    const doc = JSON.parse(aasa.text);
    const details = doc?.applinks?.details ?? [];
    if (!Array.isArray(details) || details.length !== 1) fail("expected one applinks.details entry");
    const d = details[0] ?? {};
    if ("paths" in d || "appID" in d || "defaults" in d || "defaults" in doc.applinks) {
      fail("expected only the current explicit Apple route format");
    }
    const ids = d.appIDs ?? [];
    const team = typeof ids[0] === "string" ? ids[0].split(".")[0] : "";
    if (!Array.isArray(ids) || ids.length !== 1 || !TEAM.test(team) || ids[0] !== `${team}.${bundleId}`) {
      fail(`expected one app ID of the form <TEAMID>.${bundleId}`);
    }
    if (d.components?.some((c) => Object.keys(c).some((key) => key !== "/" && key !== "comment"))) {
      fail("expected unconditional path components");
    }
    const claimed = (d.components ?? []).map((c) => c["/"]);
    const want = [...paths];
    if (JSON.stringify(claimed) !== JSON.stringify(want)) fail(`claimed components ${JSON.stringify(claimed)} ≠ NATIVE_APP_PATHS ${JSON.stringify(want)}`);
    for (const c of claimed) if (/[*?]/.test(String(c))) fail(`component ${c} is a wildcard claim`);
    if (!isJson(aasa.type)) fail(`apple-app-site-association content-type is ${aasa.type}, Apple requires application/json`);
    if (failures === previousFailures) pass(`apple-app-site-association: ${ids[0]} claims ${claimed.length} exact paths = NATIVE_APP_PATHS`);
  } catch { fail("apple-app-site-association is not a valid association document"); }
}

const health = await fetchDoc("/api/health");
console.log(`INFO  /api/health HTTP ${health.status} ${health.text.slice(0, 160).replace(/\s+/g, " ")}`);

if (failures > 0) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log(al.status === 200 && aasa.status === 200 ? "APP_LINKS_SERVED_PROVEN" : "APP_LINKS_NOT_SERVED");
