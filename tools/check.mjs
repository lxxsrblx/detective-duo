// Smoke test run in CI before deploy: node tools/check.mjs
// (cases-src/ is private, so this checks only the published files.)
import { readFile, access } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const errors = [];
const err = (m) => errors.push(m);
const exists = (p) => access(path.join(root, p)).then(() => true, () => false);

for (const f of ["src/app.js", "src/icons.js", "sw.js"]) {
  try { execFileSync(process.execPath, ["--check", path.join(root, f)], { stdio: "pipe" }); }
  catch (e) { err(`${f}: syntax error\n${e.stderr}`); }
}

const load = async (f) => {
  const win = {};
  vm.runInNewContext(await readFile(path.join(root, f), "utf8"), { window: win });
  return win;
};

const ids = (await load("cases/manifest.js")).CASE_FILES;
if (!Array.isArray(ids) || !ids.length) err("cases/manifest.js: CASE_FILES is empty");

for (const id of ids || []) {
  const file = `cases/${id}.js`;
  if (!(await exists(file))) { err(`manifest lists ${id} but ${file} is missing`); continue; }
  let c;
  try { c = (await load(file)).CASES?.[0]; } catch (e) { err(`${file}: ${e.message}`); continue; }
  if (!c || c.id !== id) { err(`${file}: expected a case with id "${id}"`); continue; }
  const imgs = new Set(JSON.stringify(c).match(/assets\/img\/[\w.-]+/g) || []);
  for (const i of imgs) if (!(await exists(i))) err(`${id}: missing image ${i}`);
}

// live play only accepts progress for cases the database rules name
const rules = JSON.parse(await readFile(path.join(root, "database.rules.json"), "utf8"));
// the rules take any id shaped like a case ("words-and-a-year"), so a new case needs no rules change, as long as it keeps that shape
const named = rules.rules.rooms.$code.p.$case[".validate"], shape = new RegExp(named.match(/matches\(\/(.*)\/\)/)[1]);
for (const id of ids || []) if (!shape.test(id)) err(`${id}: case ids must look like "words-1989" for live play to accept them`);

if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
console.log(`ok: ${ids.length} case(s) checked`);
