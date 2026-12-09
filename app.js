(() => {
  "use strict";
  const ITER = 120000;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const b64e = (u) => btoa(String.fromCharCode(...u));
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

  const GROUPS = { report: "Reports", transcript: "Statements", diary: "Personal", letter: "Personal", memo: "Personal", ledger: "Records", log: "Records", form: "Records", list: "Records", map: "Records", news: "Press" };
  const ICON = { report: "📋", transcript: "🎙️", diary: "📓", letter: "✉️", memo: "⚖️", ledger: "📒", log: "🕒", form: "🗂️", list: "📃", map: "🗺️", news: "📰" };
  const KIND = { report: "Report", transcript: "Statement", diary: "Diary", letter: "Letter", memo: "Memo", ledger: "Ledger", log: "Log", form: "Record", list: "Inventory", map: "Map", news: "Press clipping" };

  // ---------- crypto ----------
  async function deriveKey(answer, saltB64) {
    const base = await crypto.subtle.importKey("raw", enc.encode(answer), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64d(saltB64), iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  }
  const gcm = async (key, w) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(w.iv) }, key, b64d(w.ct)));
  async function tryUnlock(obj, answer) {
    const key = await deriveKey(norm(answer), obj.salt);
    for (const w of obj.wraps) { try { return await gcm(key, w); } catch { /* wrong key for this wrap */ } }
    return null;
  }
  async function readStage(c, i, keyB64) {
    const k = await crypto.subtle.importKey("raw", b64d(keyB64), "AES-GCM", false, ["decrypt"]);
    return JSON.parse(dec.decode(await gcm(k, c.stages[i])));
  }

  // ---------- state ----------
  const cases = [];
  const store = (c) => {
    const K = "dd:" + c.id;
    const s = Object.assign({ keys: [], notes: "", read: {}, cleared: {}, hinted: {} }, JSON.parse(localStorage.getItem(K) || "{}"));
    return { s, save: () => localStorage.setItem(K, JSON.stringify(s)), K };
  };
  const solvedCount = (c) => { const { s } = store(c); let n = 0; while (s.keys[n]) n++; return n; };

  let cur = null; // {c, st, payloads, docs}
  async function load(c) {
    const st = store(c);
    const payloads = [];
    for (let i = 0; i < c.objectives.length && st.s.keys[i]; i++) {
      try { payloads[i] = await readStage(c, i, st.s.keys[i]); } catch { st.s.keys.length = i; break; }
    }
    cur = { c, st, payloads };
    cur.docs = buildDocs();
  }
  function buildDocs() {
    const { c, payloads } = cur;
    const docs = c.docs0.map((d, n) => ({ ...d, stage: 0, id: `0-${n}` }));
    payloads.forEach((p, i) => p.docs.forEach((d, n) => docs.push({ ...d, stage: i + 1, id: `${i + 1}-${n}` })));
    return docs;
  }

  // ---------- views ----------
  const app = $("#app");
  function stars(n) { return "★".repeat(n) + "☆".repeat(5 - n); }

  function home() {
    document.title = "Detective Duo · Cold Case Files";
    cur = null;
    app.innerHTML = `
      <header class="hero"><div class="stamp">COLD CASE FILES</div><h1>Detective Duo</h1>
        <p>A box of unsolved cases and two detectives. Pick a file from the archive.</p></header>
      <main class="wrap"><h2 class="sect">The Archive</h2><div class="shelf">` +
      cases.map((c) => {
        const n = solvedCount(c), t = c.objectives.length, done = n === t;
        return `<a class="folder ${done ? "closed" : ""}" href="#/${c.id}">
          <span class="tab-label">${done ? "CLOSED" : n ? "IN PROGRESS" : "NEW"}</span>
          <h3>${esc(c.title)}</h3><p class="meta">${esc(c.tagline)}</p>
          <p class="diff" title="Difficulty">${stars(c.difficulty || 3)}</p>
          <div class="bar"><i style="width:${(n / t) * 100}%"></i></div><p class="meta">${n}/${t} objectives solved</p></a>`;
      }).join("") +
      `<div class="folder empty"><h3>More coming…</h3><p class="meta">The next file is still being dug out of storage.</p></div></div></main>`;
  }

  async function caseView(id, tab, keepScroll) {
    const c = cases.find((x) => x.id === id);
    if (!c) return (location.hash = "#/");
    if (!cur || cur.c.id !== id) await load(c);
    document.title = c.title + " · Detective Duo";
    const { st } = cur;
    const n = solvedCount(c), t = c.objectives.length, closed = n === t;
    tab = ["briefing", "evidence", "suspects", "objectives", "notes"].includes(tab) ? tab : "briefing";
    const unread = cur.docs.filter((d) => !st.s.read[d.id]).length;
    app.innerHTML = `
      <header class="casehead"><a class="back" href="#/">← Archive</a>
        <h1>${esc(c.title)}</h1><p class="meta">${esc(c.tagline)}</p>
        <div class="bar big"><i style="width:${(n / t) * 100}%"></i></div>
        <p class="meta">${closed ? "CASE CLOSED" : `${n} of ${t} objectives solved`}</p>
        <nav class="tabs">${[["briefing", "Briefing"], ["evidence", `Evidence${unread ? ` <b class="pip">${unread}</b>` : ""}`], ["suspects", "Suspects"], ["objectives", "Objectives"], ["notes", "Notebook"]]
          .map(([k, l]) => `<a href="#/${id}/${k}" class="${k === tab ? "on" : ""}">${l}</a>`).join("")}</nav></header>
      <main class="wrap" id="pane"></main>
      <footer><button class="link" id="reset">Reset this case</button></footer>`;
    $("#reset").onclick = () => { if (confirm("Wipe ALL progress and notes for this case on this device?")) { localStorage.removeItem(st.K); cur = null; caseView(id, "briefing"); } };
    ({ briefing, evidence, suspects, objectives, notes }[tab])($("#pane"));
    if (!keepScroll) scrollTo(0, 0);
  }

  function briefing(p) {
    const { c, payloads } = cur;
    const last = payloads[c.objectives.length - 1];
    p.innerHTML = `<h2 class="sect">The Case</h2><div class="prose">${c.briefing}</div>` +
      (last ? `<div class="closed-box"><h2>Case Closed</h2>${last.epilogue}</div>` : `<p><a class="btn" href="#/${c.id}/evidence">Open the evidence box →</a></p>`);
  }

  let filter = "All", query = "";
  function evidence(p) {
    const { docs, st } = cur;
    const groups = ["All", ...new Set(docs.map((d) => GROUPS[d.kind] || "Other"))];
    p.innerHTML = `<h2 class="sect">Evidence Box <span class="meta">${docs.length} files</span></h2>
      <div class="tools"><input id="q" type="search" placeholder="Search the files…" value="${esc(query)}">
      <div class="chips">${groups.map((g) => `<button class="chip ${g === filter ? "on" : ""}" data-g="${g}">${g}</button>`).join("")}</div></div><div id="files" class="files"></div>`;
    const draw = () => {
      const q = query.toLowerCase();
      const list = docs.filter((d) => (filter === "All" || GROUPS[d.kind] === filter) && (!q || (d.title + " " + d.body.replace(/<[^>]+>/g, " ")).toLowerCase().includes(q)));
      list.sort((a, b) => b.stage - a.stage);
      $("#files").innerHTML = list.length ? list.map((d) => `
        <button class="file ${d.kind} ${st.s.read[d.id] ? "" : "unread"}" data-id="${d.id}">
          <span class="ico">${ICON[d.kind] || "📄"}</span>
          <span class="ft"><b>${esc(d.title)}</b><small>${KIND[d.kind] || ""} · ${d.meta}</small></span>
          ${st.s.read[d.id] ? "" : '<span class="new">NEW</span>'}</button>`).join("") : `<p class="meta">Nothing matches.</p>`;
    };
    draw();
    $("#q").oninput = (e) => { query = e.target.value; draw(); };
    p.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { filter = b.dataset.g; evidence(p); }));
    $("#files").onclick = (e) => { const f = e.target.closest(".file"); if (f) openDoc(f.dataset.id); };
  }

  function suspects(p) {
    const { c, st } = cur;
    p.innerHTML = `<h2 class="sect">Suspects &amp; Persons of Interest</h2>
      <p class="meta">Tap <b>Rule out</b> when you're confident someone is cleared. It's only a note to yourselves.</p><div class="cards">` +
      c.suspects.map((s, i) => `<div class="card ${st.s.cleared[i] ? "out" : ""}"><h3>${esc(s.name)}</h3><p class="meta">${esc(s.role)}</p><p>${esc(s.note)}</p>
        <button class="btn small" data-i="${i}">${st.s.cleared[i] ? "Put back on the board" : "Rule out"}</button></div>`).join("") + `</div>`;
    p.onclick = (e) => { const b = e.target.closest("[data-i]"); if (!b) return; st.s.cleared[b.dataset.i] = !st.s.cleared[b.dataset.i]; st.save(); suspects(p); };
  }

  function objectives(p) {
    const { c, st, payloads } = cur;
    p.innerHTML = `<h2 class="sect">Objectives</h2>` + c.objectives.map((o, i) => {
      const done = !!st.s.keys[i], open = i === 0 || !!st.s.keys[i - 1];
      if (done) return `<div class="obj done"><h3>Objective ${i + 1} ✔</h3><p>${esc(o.q)}</p><p class="ok">${esc(payloads[i].msg)}</p></div>`;
      if (!open) return `<div class="obj locked"><h3>Objective ${i + 1}</h3><p class="meta">🔒 Solve objective ${i} to unlock.</p></div>`;
      return `<div class="obj" data-i="${i}"><h3>Objective ${i + 1}</h3><p>${esc(o.q)}</p>
        <form><input name="a" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(o.placeholder)}" required><button class="btn">Submit</button></form>
        <p class="msg" aria-live="polite"></p>
        <button class="link hintbtn" type="button">${st.s.hinted[i] ? "Hide hint" : "Need a hint?"}</button>
        <p class="hint" ${st.s.hinted[i] ? "" : "hidden"}>${esc(o.hint)}</p></div>`;
    }).join("");
    p.querySelectorAll(".obj[data-i]").forEach((box) => {
      const i = +box.dataset.i, msg = $(".msg", box), hint = $(".hint", box);
      $(".hintbtn", box).onclick = (e) => { hint.hidden = !hint.hidden; st.s.hinted[i] = !hint.hidden; st.save(); e.target.textContent = hint.hidden ? "Need a hint?" : "Hide hint"; };
      $("form", box).onsubmit = async (e) => {
        e.preventDefault();
        const btn = $("button.btn", box); btn.disabled = true; msg.className = "msg"; msg.textContent = "Checking…";
        const raw = await tryUnlock(c.objectives[i], new FormData(e.target).get("a"));
        btn.disabled = false;
        if (!raw) { msg.className = "msg bad"; msg.textContent = "Not quite. Go back through the files."; return; }
        st.s.keys[i] = b64e(raw);
        cur.payloads[i] = await readStage(c, i, st.s.keys[i]);
        cur.docs = buildDocs(); st.save();
        const closed = i === c.objectives.length - 1;
        const target = `#/${c.id}/${closed ? "briefing" : "evidence"}`;
        if (location.hash === target) route(); else location.hash = target;
        flash(closed ? "Case closed!" : `Objective ${i + 1} solved · ${cur.payloads[i].docs.length} new file${cur.payloads[i].docs.length === 1 ? "" : "s"}`);
      };
    });
  }

  function notes(p) {
    const { st } = cur;
    p.innerHTML = `<h2 class="sect">Detective's Notebook</h2><p class="meta">Saved on this device. Write down contradictions, times, theories.</p>
      <textarea id="nb" placeholder="Who lied? Who's missing? What doesn't add up?">${esc(st.s.notes)}</textarea>`;
    $("#nb").oninput = (e) => { st.s.notes = e.target.value; st.save(); };
  }

  function flash(t) {
    const el = document.createElement("div"); el.className = "toast"; el.textContent = t; document.body.append(el);
    setTimeout(() => el.remove(), 3500);
  }

  // ---------- reader ----------
  let openIdx = -1, viewList = [];
  function openDoc(id) {
    const { docs, st } = cur;
    viewList = [...docs].sort((a, b) => b.stage - a.stage);
    openIdx = viewList.findIndex((d) => d.id === id);
    showDoc();
  }
  function showDoc() {
    const d = viewList[openIdx], { st } = cur;
    $("#reader-doc").innerHTML = `<article class="doc ${d.kind}"><h3>${esc(d.title)}</h3><div class="meta">${KIND[d.kind] || ""} · ${d.meta}</div>${d.body}</article>`;
    $("#reader").hidden = false; document.body.classList.add("noscroll");
    $("#prev").disabled = openIdx <= 0; $("#next").disabled = openIdx >= viewList.length - 1;
    if (!st.s.read[d.id]) { st.s.read[d.id] = true; st.save(); }
    $(".reader-box").scrollTop = 0;
  }
  function closeDoc() {
    if ($("#reader").hidden) return;
    $("#reader").hidden = true; document.body.classList.remove("noscroll");
    if (cur) route(true);
  }
  $("#reader").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeDoc(); });
  $("#prev").onclick = () => { if (openIdx > 0) { openIdx--; showDoc(); } };
  $("#next").onclick = () => { if (openIdx < viewList.length - 1) { openIdx++; showDoc(); } };
  addEventListener("keydown", (e) => {
    if ($("#reader").hidden) return;
    if (e.key === "Escape") closeDoc();
    if (e.key === "ArrowLeft") $("#prev").click();
    if (e.key === "ArrowRight") $("#next").click();
  });

  // ---------- router ----------
  function route(keepScroll) {
    const [, id, tab] = location.hash.split("/");
    if (!id) return home();
    caseView(id, tab, keepScroll === true);
  }
  addEventListener("hashchange", () => route());

  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement("script"); s.src = `${src}?v=${window.V || 0}`; s.onload = res; s.onerror = () => rej(new Error(src)); document.head.append(s); });
  }
  (async () => {
    window.CASES = [];
    for (const f of window.CASE_FILES || []) await loadScript(`cases/${f}.js`);
    cases.push(...window.CASES);
    route();
  })().catch((e) => { app.innerHTML = `<p class="loading">Couldn't open the archive: ${esc(e.message)}</p>`; });
})();
