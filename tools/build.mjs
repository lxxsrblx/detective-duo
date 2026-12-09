// Build tool: cases-src/*.mjs (readable, has the answers)  ->  cases/*.js (encrypted)
//
//   node tools/build.mjs
//
// Each objective's accepted answers are used to derive keys (PBKDF2) that wrap a
// random stage key; the stage key encrypts the documents that objective unlocks.
// The site can only decrypt a stage by typing a correct answer.
import { readdir, writeFile, mkdir } from "node:fs/promises";
import { webcrypto as crypto } from "node:crypto";
import { pathToFileURL } from "node:url";
import path from "node:path";

const ITER = 120000;
const root = path.resolve(import.meta.dirname, "..");
const enc = new TextEncoder();
const b64 = (u) => Buffer.from(u).toString("base64");
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

async function deriveKey(answer, salt, usage) {
  const base = await crypto.subtle.importKey("raw", enc.encode(answer), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, usage);
}
async function seal(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
  return { iv: b64(iv), ct: b64(ct) };
}

async function buildCase(src) {
  const out = {
    id: src.id, title: src.title, tagline: src.tagline, difficulty: src.difficulty,
    briefing: src.briefing, suspects: src.suspects, docs0: src.docs.filter((d) => !d.stage),
    objectives: [], stages: [],
  };
  const n = src.objectives.length;
  for (let i = 0; i < n; i++) {
    const o = src.objectives[i];
    if (!o.answers?.length) throw new Error(`${src.id}: objective ${i + 1} has no answers`);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const wraps = [];
    for (const a of o.answers) wraps.push(await seal(await deriveKey(norm(a), salt, ["encrypt"]), raw));
    out.objectives.push({ q: o.q, placeholder: o.placeholder, hint: o.hint, salt: b64(salt), wraps });
    const payload = { msg: o.message || "", docs: src.docs.filter((d) => d.stage === i + 1), epilogue: i === n - 1 ? src.epilogue : undefined };
    const stageKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
    out.stages.push(await seal(stageKey, enc.encode(JSON.stringify(payload))));
  }
  const bad = src.docs.filter((d) => d.stage > n);
  if (bad.length) throw new Error(`${src.id}: docs with stage beyond last objective: ${bad.map((d) => d.title)}`);
  return out;
}

await mkdir(path.join(root, "cases"), { recursive: true });
const srcDir = path.join(root, "cases-src");
const files = (await readdir(srcDir)).filter((f) => f.endsWith(".mjs"));
const built = [];
for (const f of files) {
  const src = (await import(pathToFileURL(path.join(srcDir, f)).href)).default;
  const out = await buildCase(src);
  await writeFile(path.join(root, "cases", `${src.id}.js`), `(window.CASES=window.CASES||[]).push(${JSON.stringify(out)});\n`);
  built.push({ id: src.id, order: src.order ?? 99 });
  console.log(`built ${src.id}: ${src.objectives.length} objectives, ${src.docs.length} docs`);
}
// manifest lists every built case file that exists (so cases built on another machine stay listed)
const have = (await readdir(path.join(root, "cases"))).filter((f) => f.endsWith(".js") && f !== "manifest.js").map((f) => f.slice(0, -3));
const order = Object.fromEntries(built.map((b) => [b.id, b.order]));
have.sort((a, b) => (order[a] ?? 99) - (order[b] ?? 99) || a.localeCompare(b));
await writeFile(path.join(root, "cases", "manifest.js"), `window.CASE_FILES=${JSON.stringify(have)};\n`);
