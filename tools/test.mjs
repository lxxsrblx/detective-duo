// Plays the made-up case in tools/test/ in headless Chrome, at desktop and phone width:  node tools/test.mjs
// Everything happens in a temporary copy of the site. Set CHROME to point at a browser it can't find.
import { cp, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCase } from "./build.mjs";
import testCase from "./test/case.mjs";

const root = path.resolve(import.meta.dirname, "..");
const chrome = [process.env.CHROME, "google-chrome-stable", "google-chrome", "chromium", "chromium-browser"].find((c) => {
  if (!c) return false;
  try { execFileSync(c, ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
});
if (!chrome) { console.error("test: no Chrome or Chromium found (set CHROME)"); process.exit(1); }

const dir = await mkdtemp(path.join(tmpdir(), "dd-test-"));
let failed = false;
try {
  for (const f of ["src", "assets", "index.html"]) await cp(path.join(root, f), path.join(dir, f), { recursive: true });
  await cp(path.join(root, "tools/test/play.js"), path.join(dir, "play.js"));
  const log = console.log; console.log = () => {};
  const built = await buildCase(testCase); console.log = log;
  await cp(path.join(root, "cases/manifest.js"), path.join(dir, "cases/manifest.js"));
  await writeFile(path.join(dir, "cases/manifest.js"), `window.CASE_FILES=["${built.id}"];\n`);
  await writeFile(path.join(dir, "cases", `${built.id}.js`), `(window.CASES=window.CASES||[]).push(${JSON.stringify(built)});\n`);
  const setup = `<script>window.errors=[];addEventListener("error",(e)=>errors.push(e.message));addEventListener("unhandledrejection",(e)=>errors.push(String(e.reason)));
localStorage.clear();localStorage.setItem("dd:test-case",JSON.stringify({modeSet:true,briefed:true}));location.hash="#/test-case/briefing";</script>`;
  const page = (await readFile(path.join(dir, "index.html"), "utf8")).replace('<script src="src/app.js?v=__V__"></script>', (tag) => `${setup}${tag}<script src="play.js"></script>`);
  if (!page.includes("play.js")) throw new Error("index.html: couldn't find where the app is loaded");
  await writeFile(path.join(dir, "test.html"), page);

  for (const [name, size] of [["desktop", "1280,900"], ["phone", "500,850"]]) {
    const dom = execFileSync(chrome, ["--headless", "--disable-gpu", "--no-first-run", ...(process.env.CI ? ["--no-sandbox"] : []),
      "--allow-file-access-from-files", `--user-data-dir=${path.join(dir, "profile-" + name)}`, `--window-size=${size}`,
      "--virtual-time-budget=20000000", "--dump-dom", `file://${dir}/test.html`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 180000, maxBuffer: 1 << 26 });
    const report = dom.match(/<pre id="report">([\s\S]*?)\nEND<\/pre>/)?.[1] ?? "FAIL no report: the page never finished";
    const bad = report.split("\n").filter((l) => !l.startsWith("ok "));
    console.log(`${name}: ${bad.length ? "FAILED" : `${report.split("\n").length} checks passed`}`);
    if (bad.length) { failed = true; console.log(report); }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
