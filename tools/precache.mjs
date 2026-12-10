// Run by the deploy (after the smoke test): writes the list of every file the game needs into sw.js,
// so the installed app can save the whole archive for offline play on its first visit.
//
//   node tools/precache.mjs
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
async function walk(dir) {
  const out = [];
  for (const e of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...(await walk(rel)));
    else out.push(rel);
  }
  return out;
}
const files = ["manifest.webmanifest", ...(await walk("src")), ...(await walk("cases")), ...(await walk("assets"))]
  .filter((f) => !/(^|\/)\./.test(f)).sort();
const sw = path.join(root, "sw.js"), src = await readFile(sw, "utf8");
if (!/\/\*FILES\*\/.*?\/\*END\*\//s.test(src)) throw new Error("sw.js: FILES markers not found");
// each file with a fingerprint of its contents, so an installed app only downloads what actually changed
const listed = await Promise.all(files.map(async (f) => [f, createHash("sha1").update(await readFile(path.join(root, f))).digest("hex").slice(0, 12)]));
await writeFile(sw, src.replace(/\/\*FILES\*\/.*?\/\*END\*\//s, `/*FILES*/${JSON.stringify(listed)}/*END*/`));
console.log(`sw.js: ${files.length} files to save for offline`);
