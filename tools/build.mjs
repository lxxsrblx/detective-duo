// Build tool: cases-src/*.mjs (readable, has the answers)  ->  cases/*.js (encrypted)
//
//   node tools/build.mjs <id>   builds one case, leaving the others as they are
//   node tools/build.mjs        builds all
// A rebuild keeps the published stage keys, so players keep their progress (don't add or reorder documents
// within a stage of a published case: progress refers to them by position).
//
// Each objective's accepted answers are used to derive keys (PBKDF2) that wrap a
// random stage key; the stage key encrypts the documents that objective unlocks.
// The site can only decrypt a stage by typing a correct answer.
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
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

const sha = async (t) => Buffer.from(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(norm(t))))).toString("hex");

// `old` is the published case: its stage keys are kept, so players' progress survives a rebuild
async function keptKey(old, answers) {
  for (const a of old ? answers : []) {
    const key = await deriveKey(norm(a), Buffer.from(old.salt, "base64"), ["decrypt"]);
    for (const w of old.wraps) {
      try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(w.iv, "base64") }, key, Buffer.from(w.ct, "base64"))); } catch { /* another answer's wrap */ }
    }
  }
}

export async function buildCase(src, old) {
  const n = src.objectives.length;
  const fail = (m) => { throw new Error(`${src.id}: ${m}`); };
  // ---- validate docs
  const stageOf = new Map();
  for (const d of src.docs) { if (stageOf.has(d.title)) fail(`duplicate doc title "${d.title}"`); stageOf.set(d.title, d.stage || 0); }
  if (src.docs.some((d) => d.stage > n)) fail("doc stage beyond last objective");
  const suspectIdx = new Map(src.suspects.map((s, i) => [s.name, i]));
  const refStage = (ref) => {
    const [t, v] = [ref.slice(0, 2), ref.slice(2)];
    if (t === "d:") { if (!stageOf.has(v)) fail(`link/proof refers to unknown doc "${v}"`); return stageOf.get(v); }
    if (t === "s:") { if (!suspectIdx.has(v)) fail(`link refers to unknown suspect "${v}"`); return 0; }
    fail(`bad ref "${ref}"`);
  };

  // ---- extras: a phone call after objective `after`, the night to put in order, the replay after closing
  if (src.call && !(src.call.after >= 1 && src.call.after < n && src.call.questions?.length > 2)) fail("call needs `after` and at least 3 questions");
  if (src.night && src.night.length < 4) fail("night needs at least 4 events");
  for (const x of src.scene || []) if (!stageOf.has(x.clue)) fail(`scene refers to unknown doc "${x.clue}"`);

  // ---- more: how each suspect takes a file (by kind, or that very file), and a second round of good cop, bad cop
  const reacts = Array.from({ length: n + 1 }, () => []), rounds = [];
  const about = [], files0 = src.suspects.map(() => ({}));
  for (const [name, m] of Object.entries(src.more || {})) {
    const si = suspectIdx.get(name);
    if (si === undefined) fail(`more: unknown suspect "${name}"`);
    about[si] = m.about;
    for (const [t, text] of Object.entries(m.files || {})) {
      if (!stageOf.has(t)) fail(`more: ${name} reacts to unknown doc "${t}"`);
      if (stageOf.get(t)) reacts[stageOf.get(t)].push({ s: si, t, text }); else files0[si][t] = text;
    }
    if (m.round2) {
      const r = m.round2;
      if (!(["soft", "hard"].includes(r.opens) && r.soft && r.hard && r.extra)) fail(`more: ${name} round2 needs opens (soft|hard), soft, hard and extra`);
      rounds.push({ s: si, ...r });
    }
  }

  // ---- the crime lab: tests on exhibits, each arriving with the stage its exhibit opens in (never before stage 1)
  const labAt = Array.from({ length: n + 1 }, () => []);
  for (const t of src.lab || []) {
    if (!/^[\w-]{1,30}$/.test(t.id || "") || !t.test || !t.result) fail(`lab test needs id, test and result`);
    if (!stageOf.has(t.doc)) fail(`lab test ${t.id}: unknown doc "${t.doc}"`);
    labAt[Math.max(1, stageOf.get(t.doc))].push({ id: t.id, doc: t.doc, test: t.test, result: t.result });
  }

  // ---- quotes: what one suspect said, put to another. `crack: true` quotes their broken lie instead of their answer;
  // `breaks` names a lie of the one confronted that this quote breaks. A quote arrives with the later of the two.
  const talkOf = (name, id) => src.suspects[suspectIdx.get(name)]?.talk?.find((t) => t.id === id);
  const quotes0 = [], quotesAt = Array.from({ length: n + 1 }, () => []);
  for (const q of src.quotes || []) {
    const from = talkOf(q.from, q.id), to = suspectIdx.get(q.to);
    if (!from || to === undefined || !q.text) fail(`quote ${q.from}/${q.id} -> ${q.to}: unknown suspect or question`);
    if (q.crack && !from.lie) fail(`quote ${q.from}/${q.id}: crack, but that answer isn't a lie`);
    const lie = q.breaks && talkOf(q.to, q.breaks);
    if (q.breaks && !lie?.lie) fail(`quote ${q.from}/${q.id} -> ${q.to}: breaks "${q.breaks}", which isn't a lie`);
    const stage = Math.max(from.stage || 0, lie?.stage || 0);
    const out = { f: suspectIdx.get(q.from), id: q.id, c: q.crack ? 1 : undefined, t: to, text: q.text, b: q.breaks };
    (stage ? quotesAt[stage] : quotes0).push(out);
  }

  // ---- talk items: split by stage, hash the proofs
  const talk0 = src.suspects.map(() => []);
  const talkStaged = Array.from({ length: n + 1 }, () => []);
  for (const [si, s] of src.suspects.entries()) {
    if (s.cop && !(["soft", "hard"].includes(s.cop.opens) && s.cop.soft && s.cop.hard && s.cop.extra)) fail(`suspect ${s.name}: cop needs opens (soft|hard), soft, hard and extra`);
    const ids = new Set();
    for (const it of s.talk || []) {
      if (!it.id || ids.has(it.id)) fail(`suspect ${s.name}: missing/duplicate talk id "${it.id}"`);
      ids.add(it.id);
      const stage = it.stage || 0;
      const out = { id: it.id, q: it.q, a: it.a };
      // tells: the body language that goes with each answer, in the order of `talk`
      const tells = src.more?.[s.name]?.tells;
      if (tells) { if (tells.length !== s.talk.length) fail(`${s.name}: ${tells.length} tells for ${s.talk.length} questions`); out.tell = tells[s.talk.indexOf(it)]; }
      if (it.needs) { if (!(s.talk || []).some((x) => x.id === it.needs)) fail(`${s.name}/${it.id}: needs unknown "${it.needs}"`); out.needs = it.needs; }
      if (it.lie) {
        for (const t of it.lie.proof) if (!stageOf.has(t)) fail(`${s.name}/${it.id}: unknown proof doc "${t}"`);
        const latest = Math.max(...it.lie.proof.map((t) => stageOf.get(t)));
        if (latest > stage) fail(`${s.name}/${it.id}: proof doc is stage ${latest}, item only stage ${stage}`);
        out.lie = { proof: await Promise.all(it.lie.proof.map(sha)), crack: it.lie.crack };
      }
      if (stage === 0) talk0[si].push(out); else talkStaged[stage].push({ s: si, ...out });
    }
  }
  // ---- links: stage = when both ends exist
  const links0 = []; const linksStaged = Array.from({ length: n + 1 }, () => []);
  for (const l of src.links || []) {
    const stage = Math.max(refStage(l.a), refStage(l.b));
    (stage === 0 ? links0 : linksStaged[stage]).push({ a: l.a, b: l.b, text: l.text });
  }

  const out = {
    id: src.id, title: src.title, tagline: src.tagline, difficulty: src.difficulty, caseNo: src.caseNo, cover: src.cover, victimPhoto: src.victimPhoto, facts: src.facts || [],
    briefing: src.briefing,
    suspects: src.suspects.map((s, i) => ({ name: s.name, photo: s.photo, role: s.role, note: s.note, intro: s.intro, deflect: s.deflect, about: about[i], files: files0[i], cop: s.cop, talk: talk0[i] })),
    links0, quotes0, docs0: src.docs.filter((d) => !d.stage),
    objectives: [], stages: [],
  };
  for (let i = 0; i < n; i++) {
    const o = src.objectives[i];
    if (!o.answers?.length) fail(`objective ${i + 1} has no answers`);
    const kept = await keptKey(old?.objectives[i], o.answers);
    const salt = kept ? new Uint8Array(Buffer.from(old.objectives[i].salt, "base64")) : crypto.getRandomValues(new Uint8Array(16));
    const raw = kept || crypto.getRandomValues(new Uint8Array(32));
    if (old?.objectives[i] && !kept) console.warn(`  objective ${i + 1}: no answer matches the published one, so progress past it resets`);
    const wraps = [];
    for (const a of o.answers) wraps.push(await seal(await deriveKey(norm(a), salt, ["encrypt"]), raw));
    // theory: the files that hold up as motive, means and opportunity in the final accusation
    let theory;
    if (o.theory) {
      theory = {};
      for (const part of ["motive", "means", "opportunity"]) {
        const files = o.theory[part];
        if (!files?.length) fail(`objective ${i + 1}: theory has no ${part}`);
        for (const t of files) if (!stageOf.has(t)) fail(`objective ${i + 1}: unknown theory doc "${t}"`);
        theory[part] = await Promise.all(files.map(sha));
      }
    }
    out.objectives.push({ q: o.q, placeholder: o.placeholder, hint: o.hint, theory, salt: b64(salt), wraps });
    const payload = { msg: o.message || "", docs: src.docs.filter((d) => d.stage === i + 1), talks: talkStaged[i + 1], links: linksStaged[i + 1], epilogue: i === n - 1 ? src.epilogue : undefined,
      lab: labAt[i + 1], quotes: quotesAt[i + 1], reacts: reacts[i + 1], rounds: i === 0 ? rounds : undefined,
      call: src.call?.after === i + 1 ? src.call : undefined, night: i === n - 2 ? src.night : undefined, scene: i === n - 1 ? src.scene : undefined };
    const stageKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
    out.stages.push(await seal(stageKey, enc.encode(JSON.stringify(payload))));
  }
  console.log(`  ${src.docs.length} docs, ${src.suspects.reduce((a, s) => a + (s.talk || []).length, 0)} talk items, ${(src.links || []).length} board links`);
  return out;
}

// building the private cases only happens when run directly; the tests import buildCase
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await mkdir(path.join(root, "cases"), { recursive: true });
  const srcDir = path.join(root, "cases-src");
  const only = process.argv[2];
  const files = (await readdir(srcDir)).filter((f) => f.endsWith(".mjs") && (!only || f === `${only}.mjs`));
  if (!files.length) throw new Error(`no case source for "${only}"`);
  const built = [];
  for (const f of files) {
    const src = (await import(pathToFileURL(path.join(srcDir, f)).href)).default;
    const published = await readFile(path.join(root, "cases", `${src.id}.js`), "utf8").catch(() => "");
    const out = await buildCase(src, published ? JSON.parse(published.slice(published.indexOf(".push(") + 6, published.lastIndexOf(");"))) : undefined);
    await writeFile(path.join(root, "cases", `${src.id}.js`), `(window.CASES=window.CASES||[]).push(${JSON.stringify(out)});\n`);
    built.push({ id: src.id, order: src.order ?? 99 });
    console.log(`built ${src.id}: ${src.objectives.length} objectives, ${src.docs.length} docs`);
  }
  // manifest lists every built case file that exists (so cases built on another machine stay listed)
  const have = (await readdir(path.join(root, "cases"))).filter((f) => f.endsWith(".js") && f !== "manifest.js").map((f) => f.slice(0, -3));
  const order = Object.fromEntries(built.map((b) => [b.id, b.order]));
  if (only) {
    // keep the listed order, and put a new case at the end
    const listed = JSON.parse((await readFile(path.join(root, "cases", "manifest.js"), "utf8")).match(/\[.*\]/)[0]);
    const at = (x) => (listed.includes(x) ? listed.indexOf(x) : listed.length);
    have.sort((a, b) => at(a) - at(b) || a.localeCompare(b));
  } else have.sort((a, b) => (order[a] ?? 99) - (order[b] ?? 99) || a.localeCompare(b));
  await writeFile(path.join(root, "cases", "manifest.js"), `window.CASE_FILES=${JSON.stringify(have)};\n`);
}
