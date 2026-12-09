// Detective Duo offline support.
// The deploy stamps V (the commit) and FILES (every asset, from tools/precache.mjs) into this file, so each
// deploy gets a fresh cache holding the whole game. Locally V stays "__V__" and FILES is empty: only the
// core files are cached and everything else is cached the first time it loads.
const V = "__V__";
const FILES = /*FILES*/[]/*END*/;
const CACHE = "dd-" + V;
const CORE = ["./", "src/style.css", "src/app.js", "src/icons.js", "src/sound.js", "cases/manifest.js", "manifest.webmanifest", "assets/icons/icon-192.png", "assets/icons/favicon-32.png"];
// files the page asks for with ?v=<commit>: store them under that exact URL
const VERSIONED = /^(src\/(style\.css|app\.js|icons\.js|sound\.js)|cases\/[\w-]+\.js)$/;
const withV = (f) => (VERSIONED.test(f) ? `${f}?v=${V}` : f);

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const all = [...new Set([...CORE, ...FILES])].map(withV);
    // one file failing (a flaky connection) must not stop the rest from being saved
    await Promise.all(all.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("dd-") && k !== CACHE) await caches.delete(k);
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
  const c = await caches.open(CACHE);
  const v = url.searchParams.get("v");
  // a newer page asking for newer files than this cache holds: go to the network first
  const fresh = v && v !== V;
  if (!fresh) { const hit = await c.match(req, { ignoreSearch: !v }); if (hit) return hit; }
  try {
    const res = await fetch(req);
    if (res.ok && res.type === "basic" && !req.headers.has("range")) c.put(req, res.clone());
    return res;
  } catch {
    const old = await c.match(req, { ignoreSearch: true });
    if (old) return old;
    throw new Error("offline");
  }
}
