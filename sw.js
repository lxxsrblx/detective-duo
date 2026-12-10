// Detective Duo offline support.
// The deploy stamps V (the commit) and FILES ([file, fingerprint] for every asset, from tools/precache.mjs) into this
// file. Two caches: one per deploy for the page's own versioned files, and one that lasts between deploys for
// everything else, where a file is only downloaded again when its fingerprint changes. Locally V stays "__V__" and
// FILES is empty: only the core files are cached and everything else is cached the first time it loads.
const V = "__V__";
const FILES = /*FILES*/[]/*END*/;
const CACHE = "dd-" + V, KEEP = "dd-files", PRINTS = "./__prints.json";
const CORE = ["./", "src/style.css", "src/app.js", "src/icons.js", "cases/manifest.js", "manifest.webmanifest", "assets/icons/icon-192.png", "assets/icons/favicon-32.png"];
// files the page asks for with ?v=<commit>: store them under that exact URL, in this deploy's cache
const VERSIONED = /^(src\/(style\.css|app\.js|icons\.js)|cases\/[\w-]+\.js)$/;
const withV = (f) => (VERSIONED.test(f) ? `${f}?v=${V}` : f);
const files = FILES.map((x) => (Array.isArray(x) ? x : [x, ""]));

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE), keep = await caches.open(KEEP);
    const old = await keep.match(PRINTS).then((r) => (r ? r.json() : {})).catch(() => ({}));
    const now = Object.fromEntries(files.filter(([f]) => !VERSIONED.test(f)));
    // one file failing (a flaky connection) must not stop the rest from being saved
    const save = (cache, u) => cache.add(new Request(u, { cache: "reload" })).then(() => true, () => false);
    await Promise.all([...new Set([...CORE.filter((f) => VERSIONED.test(f) || f === "./"), ...files.map(([f]) => f).filter((f) => VERSIONED.test(f))])].map((f) => save(c, withV(f))));
    const done = { ...old };
    await Promise.all(Object.entries(now).map(async ([f, h]) => {
      if (h && old[f] === h && (await keep.match(f))) return;
      if (await save(keep, f)) done[f] = h;
    }));
    for (const f of CORE) if (!VERSIONED.test(f) && f !== "./" && !(await keep.match(f))) await save(keep, f);
    await keep.put(PRINTS, new Response(JSON.stringify(done)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("dd-") && k !== CACHE && k !== KEEP) await caches.delete(k);
    // files no longer in the game
    if (files.length) {
      const keep = await caches.open(KEEP), live = new Set(files.map(([f]) => new URL(f, self.registration.scope).href));
      for (const r of await keep.keys()) if (!r.url.endsWith("__prints.json") && !live.has(r.url.split("?")[0]) && !CORE.some((f) => new URL(f, self.registration.scope).href === r.url)) await keep.delete(r);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return; // Firebase and fonts from elsewhere go straight to the network
  if (req.mode === "navigate") { e.respondWith(page(req)); return; }
  e.respondWith(asset(req, url));
});

// the page itself: newest from the network when online, the saved copy when not
async function page(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) c.put("./", res.clone());
    return res;
  } catch {
    return (await c.match("./")) || (await c.match(req, { ignoreSearch: true })) || new Response("Offline, and the game isn't saved on this device yet.", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}

// everything else: saved copy first, otherwise fetch and save it
async function asset(req, url) {
  const v = url.searchParams.get("v"), c = await caches.open(v ? CACHE : KEEP);
  // a newer page asking for newer files than this cache holds: go to the network first
  const fresh = v && v !== V;
  if (!fresh) { const hit = (await c.match(req, { ignoreSearch: !v })) || (!v && (await caches.match(req, { ignoreSearch: true }))); if (hit) return hit; }
  try {
    const res = await fetch(req);
    if (res.ok && res.type === "basic" && !req.headers.has("range")) c.put(req, res.clone());
    return res;
  } catch {
    const old = await caches.match(req, { ignoreSearch: true });
    if (old) return old;
    throw new Error("offline");
  }
}
