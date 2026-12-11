(() => {
  "use strict";
  const ITER = 120000;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const b64e = (u) => btoa(String.fromCharCode(...u));
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  const GROUPS = { report: "Reports", transcript: "Statements", diary: "Personal", letter: "Personal", memo: "Personal", ledger: "Records", log: "Records", form: "Records", list: "Records", map: "Records", news: "Press", photo: "Photos" };
  const ICON = (kind) => window.icon(kind);
  const KIND = { report: "Report", transcript: "Statement", diary: "Diary", letter: "Letter", memo: "Memo", ledger: "Ledger", log: "Log", form: "Record", list: "Inventory", map: "Map", news: "Press clipping", photo: "Photograph" };
  const icoOf = (d) => d.thumb ? `<span class="ico pic"><img src="${esc(d.thumb)}" alt="" loading="lazy"></span>` : `<span class="ico">${ICON(d.kind)}</span>`;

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
  async function sha(title) {
    const h = await crypto.subtle.digest("SHA-256", enc.encode(norm(title)));
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ---------- state ----------
  const cases = [];
  const store = (c) => {
    const K = "dd:" + c.id;
    const base = { keys: [], answers: {}, read: {}, cleared: {}, hinted: {}, hintsUsed: {}, tries: {}, typed: {}, inked: 0, role: "solo", talk: {}, board: { pins: {}, links: [] }, stats: { wrong: 0 } };
    const s = Object.assign(base, JSON.parse(localStorage.getItem(K) || "{}"));
    return { s, save: () => { localStorage.setItem(K, JSON.stringify(s)); liveDirty(c.id); if (s.keys.length) keepSaves(); }, K };
  };
  const solvedCount = (c) => { const { s } = store(c); let n = 0; while (s.keys[n]) n++; return n; };

  let cur = null; // { c, st, payloads, docs, talks, links }
  async function load(c) {
    const st = store(c);
    const payloads = [];
    for (let i = 0; i < c.objectives.length && st.s.keys[i]; i++) {
      try { payloads[i] = await readStage(c, i, st.s.keys[i]); } catch { st.s.keys.length = i; break; }
    }
    cur = { c, st, payloads };
    // coming back after a break (2h+) with progress: the briefing opens with a "Where were we?" card
    const prev = +st.s.lastAt || 0;
    cur.back = prev && Date.now() - prev > 2 * 3600e3 && (st.s.keys.length || Object.keys(st.s.read).length) ? prev : 0;
    st.s.lastAt = Date.now(); st.save();
    rebuild();
  }
  function rebuild() {
    const { c, payloads } = cur;
    cur.docs = c.docs0.map((d, n) => ({ ...d, stage: 0, id: `0-${n}` }));
    payloads.forEach((p, i) => p.docs.forEach((d, n) => cur.docs.push({ ...d, stage: i + 1, id: `${i + 1}-${n}` })));
    splitDocs(cur.docs, c);
    cur.talks = c.suspects.map((s) => [...(s.talk || [])]);
    cur.links = [...c.links0];
    cur.reacts = c.suspects.map((s) => ({ ...s.files }));
    cur.round2 = [];
    cur.lab = payloads.flatMap((p) => p.lab || []);
    cur.quotes = [...(c.quotes0 || []), ...payloads.flatMap((p) => p.quotes || [])];
    payloads.forEach((p) => { (p.reacts || []).forEach((r) => (cur.reacts[r.s][r.t] = r.text)); (p.rounds || []).forEach((r) => (cur.round2[r.s] = r)); });
    payloads.forEach((p) => { (p.talks || []).forEach((t) => cur.talks[t.s].push(t)); cur.links.push(...(p.links || [])); });
  }
  // Duo mode: who holds which file. A case can say so itself (owner: "A" or "B" on a doc). Otherwise each batch of
  // files is ranked by how much it bears on the objective it's there for, and dealt out A, B, A, B down that ranking,
  // so the two most useful files of every batch land with different detectives. Same files in, same split out, on both phones.
  function splitDocs(docs, c) {
    const batches = new Map();
    docs.forEach((d, k) => { if (!batches.has(d.stage)) batches.set(d.stage, []); batches.get(d.stage).push([d, k]); });
    for (const [stage, list] of batches) {
      const o = c.objectives[stage], kw = o ? new Set(words(o.hint + " " + o.q)) : null;
      const score = (d) => { if (!kw) return 0; const dw = new Set(words(plain(d.title + ". " + d.body))); let n = 0; kw.forEach((w) => { if (dw.has(w)) n += w.length > 6 ? 2 : 1; }); return n; };
      const ranked = list.map(([d, k]) => [d, k, score(d)]).sort((a, b) => b[2] - a[2] || a[1] - b[1]);
      let turn = stage % 2; // alternate who gets first pick from batch to batch
      for (const [d] of ranked) { if (d.owner === "A" || d.owner === "B") continue; d.owner = turn ? "B" : "A"; turn = 1 - turn; }
    }
  }
  const talkState = (si) => cur.st.s.talk[si] || (cur.st.s.talk[si] = { log: [], asked: {}, cracked: {} });
  const askable = (si) => { const T = talkState(si); return cur.talks[si].filter((it) => !T.asked[it.id] && (!it.needs || T.cracked[it.needs])); };

  // ---------- duo mode: each detective holds half of the files ----------
  const role = () => (cur && (cur.st.s.role === "A" || cur.st.s.role === "B") ? cur.st.s.role : "solo");
  const held = (d) => role() === "solo" || d.owner === role();
  const other = () => (role() === "A" ? "B" : "A");
  const partnerMsg = () => `Detective ${other()} holds this file. Ask them to read it to you.`;

  // ---------- tiered hints ----------
  const STOP = new Set("the and that this with from have they were what when where which their there about into over than then them been your will would could should does did not but for are was who how has had its his her she him you out one all any can may our also only both each after before while".split(" "));
  const words = (t) => (t.toLowerCase().match(/[a-z]{4,}/g) || []).filter((w) => !STOP.has(w));
  const plain = (h) => h.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ").trim();
  function hintKeywords(i) { const o = cur.c.objectives[i]; return new Set(words(o.hint + " " + o.q)); }
  function hintFiles(i) {
    const kw = hintKeywords(i);
    return cur.docs.map((d) => {
      const text = plain(d.title + ". " + d.body), dw = new Set(words(text));
      let score = 0; kw.forEach((w) => { if (dw.has(w)) score += w.length > 6 ? 2 : 1; });
      return { d, score, text };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  }
  function bestPassage(text, kw) {
    let best = null, top = 1; // needs at least two matching clue words, so a stray name never counts
    text.split(/(?<=[.!?])\s+(?=[A-Z"“])/).forEach((sen) => {
      if (sen.length < 40 || sen.length > 420) return;
      let sc = 0; new Set(words(sen)).forEach((w) => { if (kw.has(w)) sc += 1; });
      if (sc > top) { top = sc; best = sen; }
    });
    return best && best.length > 240 ? best.slice(0, 237) + "…" : best;
  }
  const hintLevel = (i) => Math.min(3, +cur.st.s.hinted[i] || 0);
  function hintHtml(i) {
    const lvl = hintLevel(i), o = cur.c.objectives[i];
    let h = "";
    if (lvl >= 1) h += `<p class="hint"><b>Nudge</b>${esc(o.hint)}</p>`;
    const files = lvl >= 2 ? hintFiles(i) : [];
    const askBtn = (d) => (partner() ? ` <button class="link askfile" type="button" data-id="${d.id}">ask for it</button>` : "");
    if (lvl >= 2) h += `<p class="hint"><b>Likely files</b>${files.length ? files.map((x) => esc(x.d.title) + (role() !== "solo" && !held(x.d) ? ` <span class="whose">(Detective ${x.d.owner}’s${askBtn(x.d)})</span>` : "")).join(" · ") : "Re-read the newest files."}</p>`;
    if (lvl >= 2 && role() !== "solo" && files.length) {
      const theirs = files.filter((x) => !held(x.d)).length;
      if (theirs === files.length) h += `<p class="hint duo"><b>Teamwork</b>All of these are with Detective ${other()}. Ask them to read them out, or to show you.</p>`;
      else if (theirs) h += `<p class="hint duo"><b>Teamwork</b>You each hold part of this. Compare notes with Detective ${other()}.</p>`;
    }
    if (lvl >= 3) {
      const kw = hintKeywords(i), mine = files.filter((x) => held(x.d)).slice(0, 2);
      const quotes = mine.map((x) => [x.d.title, bestPassage(x.text, kw)]).filter((q) => q[1]);
      // nothing in your own files? point at the line in your partner's file, so you know exactly what to ask about
      const theirs = !quotes.length && role() !== "solo" ? files.filter((x) => !held(x.d)).map((x) => [x.d, bestPassage(x.text, kw)]).find((q) => q[1]) : null;
      h += `<p class="hint"><b>Closest passage</b>${quotes.length ? quotes.map(([t, q]) => `<span class="quote">“${esc(q)}” <i>${esc(t)}</i></span>`).join("")
        : theirs ? `It’s in Detective ${other()}’s file <i>${esc(theirs[0].title)}</i>. Ask them about this line:<span class="quote">“${esc(theirs[1])}”</span>${askBtn(theirs[0])}`
        : !mine.length && role() !== "solo" ? `The likely files are with Detective ${other()}. Ask them to look.` : "No single line stands out. Re-read the likely files slowly, with the question in mind."}</p>`;
    }
    return h;
  }
  const hintLabel = (i) => ["Need a hint?", "Show likely files (2 of 3)", "Show closest passage (3 of 3)"][hintLevel(i)] || "";

  // ---------- views ----------
  const app = $("#app");
  const DIFF = ["Easy", "Easy", "Medium", "Hard", "Brutal"];

  // ---------- detective rank: a shield for each closed case, and a rank for the pile of them ----------
  // A case starts at 100 points; what it took off is listed with the shield. [lowest score, name, colour]
  const SHIELDS = [[90, "Gold shield", "gold"], [70, "Silver shield", "silver"], [50, "Bronze shield", "bronze"], [0, "Tin shield", "tin"]];
  const shieldFor = (score) => SHIELDS.find(([min]) => score >= min);
  const RANKS = [[0, "Rookie"], [1, "Officer"], [150, "Sergeant"], [300, "Lieutenant"], [450, "Captain"], [540, "Chief of Detectives"]];
  function careerHtml(scores) {
    if (!scores.length) return "";
    const points = scores.reduce((a, b) => a + b, 0), at = RANKS.findLastIndex(([min]) => points >= min), next = RANKS[at + 1];
    return `<p class="career"><b>${RANKS[at][1]}</b> ${points} points${next ? ` · ${next[0] - points} to ${next[1]}` : ""}</p>`;
  }

  function home() {
    document.title = "Detective Duo · Cold Case Files";
    cur = null;
    const prog = cases.map(solvedCount);
    const solved = cases.filter((c, i) => prog[i] === c.objectives.length).length;
    const anyProgress = prog.some((n) => n > 0);
    const inProgress = cases.findIndex((c, i) => prog[i] > 0 && prog[i] < c.objectives.length);
    // the gentlest case nobody has touched yet: where a new player should begin
    const easiest = cases.reduce((best, c, i) => (prog[i] === 0 && (best < 0 || (c.difficulty || 3) < (cases[best].difficulty || 3)) ? i : best), -1);
    const newest = cases.length - 1;
    const cta = inProgress >= 0 ? [inProgress, "Continue"] : easiest >= 0 ? [easiest, anyProgress ? "Next case" : "Start with the easiest case"] : null;
    app.innerHTML = `
      <header class="hero"><div class="lamp" aria-hidden="true"></div><div class="stamp">COLD CASE FILES</div><h1>Detective Duo</h1>
        <p class="tag">A box of unsolved cases and two detectives.<br>Read the files, catch the liars, and crack the case.</p>
        <ol class="how3"><li><b>1</b> Read the files</li><li><b>2</b> Catch them lying</li><li><b>3</b> Pin the clues</li></ol>
        ${cta ? `<a class="btn cta" href="#/${cases[cta[0]].id}">${cta[1]}: ${esc(cases[cta[0]].title)} →</a>` : ""}
        <div class="homelive" id="homelive"></div>
        <p class="record">${solved} of ${cases.length} case${cases.length === 1 ? "" : "s"} closed</p>${careerHtml(cases.filter((c, i) => prog[i] === c.objectives.length).map((c) => store(c).s.score).filter(Number.isFinite))}</header>
      <main class="wrap rise"><h2 class="sect"><span class="tape">The Archive</span><span class="meta fcount" aria-live="polite"></span></h2>${filtersHtml(prog)}<div class="shelf">` +
      cases.map((c, i) => {
        const n = prog[i], t = c.objectives.length, done = n === t, score = done ? store(c).s.score : undefined;
        const label = done ? ["CLOSED", ""] : n ? ["IN PROGRESS", ""] : i === easiest && !anyProgress ? ["START HERE", "start"] : i === newest ? ["NEW", ""] : null;
        return `<a class="folder ${done ? "closed" : ""}" href="#/${c.id}" data-open="${done ? 0 : 1}" data-easy="${(c.difficulty || 3) <= 2 ? 1 : 0}" data-crime="${crimeOf(c)}">
          <span class="clip" aria-hidden="true"></span>
          ${label ? `<span class="tab-label ${label[1]}">${label[0]}</span>` : ""}
          ${c.cover ? `<img class="cover" src="${esc(c.cover)}" alt="" loading="lazy">` : ""}<p class="caseno">CASE No. ${esc(c.caseNo || "")}</p>
          <h3>${esc(c.title)}</h3><p class="meta">${esc(c.tagline)}</p>
          <div class="cardfoot"><span class="dpill" title="Difficulty ${c.difficulty || 3} of 5">${DIFF[(c.difficulty || 3) - 1]}</span>${Number.isFinite(score) ? `<span class="shield ${shieldFor(score)[2]}">${shieldFor(score)[1]}</span>` : ""}<span class="solvedtxt">${n} / ${t} solved</span></div>
          <ol class="steps sm" aria-hidden="true">${c.objectives.map((_, k) => `<li class="${k < n ? "on" : ""}"></li>`).join("")}</ol></a>`;
      }).join("") +
      `<div class="folder empty"><p class="caseno">CASE No. ${String(cases.length + 1).padStart(3, "0")}</p><h3>More coming…</h3><p class="meta">The next file is still being dug out of storage.</p></div>` +
      `<p class="folder empty nomatch" hidden>No case fits all of those. <button type="button" class="link" id="f-clear">Clear the filters</button></p></div></main>`;
    filtersWire();
    liveHome(); livePush();
  }

  // ---------- archive filters: "something easy I haven't done" in one tap ----------
  // The kind of case comes from its title, so a new case needs no extra field: "Who Killed…" is a murder,
  // "Where Did…" a disappearance, "Who Stole / Took / Opened…" a theft.
  const CRIMES = [["murder", "Murder", /^who (killed|murdered|poisoned)\b/i], ["missing", "Missing", /^(where|who was)\b/i], ["theft", "Theft", /^who (stole|took|robbed|opened|swapped|drained)\b/i]];
  const crimeOf = (c) => (CRIMES.find(([, , re]) => re.test(c.title)) || [""])[0];
  let filt = (() => { try { return { open: false, easy: false, crime: "", ...JSON.parse(localStorage.getItem("dd:filter") || "{}") }; } catch { return { open: false, easy: false, crime: "" }; } })();
  function filtersHtml(prog) {
    const done = (i) => prog[i] === cases[i].objectives.length;
    const chips = [];
    if (cases.some((_, i) => done(i)) || filt.open) chips.push(["open", "Not solved"]);
    if (cases.some((c) => (c.difficulty || 3) <= 2)) chips.push(["easy", "Easy"]);
    CRIMES.forEach(([k, name]) => { if (cases.some((c) => crimeOf(c) === k)) chips.push(["crime:" + k, name]); });
    if (chips.length < 2) return "";
    // wide screens get buttons; phones get two dropdowns (which cases, which crime) that set the same filters
    const showOpts = [["", "All cases"], ...(chips.some(([k]) => k === "open") ? [["open", "Not solved"]] : []), ...(chips.some(([k]) => k === "easy") ? [["easy", "Easy"]] : []),
      ...(chips.some(([k]) => k === "open") && chips.some(([k]) => k === "easy") ? [["open+easy", "Easy, unsolved"]] : [])];
    const crimeOpts = [["", "Any crime"], ...chips.filter(([k]) => k.startsWith("crime:")).map(([k, name]) => [k.slice(6), name])];
    const sel = (id, label, opts) => `<label class="fsel"><span class="sr">${label}</span><select id="${id}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>`;
    return `<div class="filters" role="group" aria-label="Show only">${chips.map(([k, name]) => `<button type="button" class="chip" data-f="${k}" aria-pressed="false">${name}</button>`).join("")}</div>
      <div class="filters-sm">${sel("f-show", "Which cases", showOpts)}${crimeOpts.length > 1 ? sel("f-crime", "Which crime", crimeOpts) : ""}</div>`;
  }
  function filtersWire() {
    const bar = $(".filters"); if (!bar) return;
    const apply = () => {
      const folders = [...document.querySelectorAll(".shelf .folder[data-crime]")];
      let shown = 0;
      folders.forEach((f) => {
        const ok = (!filt.open || f.dataset.open === "1") && (!filt.easy || f.dataset.easy === "1") && (!filt.crime || f.dataset.crime === filt.crime);
        f.hidden = !ok; if (ok) shown++;
      });
      const any = filt.open || filt.easy || filt.crime;
      bar.querySelectorAll(".chip").forEach((b) => { const [k, v] = b.dataset.f.split(":"); b.setAttribute("aria-pressed", String(v ? filt.crime === v : !!filt[k])); });
      const fc = $(".fcount"); if (fc) fc.textContent = any ? `${shown} of ${folders.length} cases` : "";
      const fs = $("#f-show"), fcr = $("#f-crime"), want = [filt.open && "open", filt.easy && "easy"].filter(Boolean).join("+");
      if (fs) fs.value = [...fs.options].some((o) => o.value === want) ? want : "";
      if (fcr) fcr.value = filt.crime;
      const more = $(".shelf .folder.empty:not(.nomatch)"), none = $(".shelf .nomatch");
      if (more) more.hidden = !!any;
      if (none) none.hidden = !any || shown > 0;
      localStorage.setItem("dd:filter", JSON.stringify(filt));
    };
    bar.onclick = (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      const [k, v] = b.dataset.f.split(":");
      if (v) filt.crime = filt.crime === v ? "" : v; else filt[k] = !filt[k];
      apply();
    };
    const fs = $("#f-show"), fcr = $("#f-crime");
    if (fs) fs.onchange = () => { filt.open = fs.value.includes("open"); filt.easy = fs.value.includes("easy"); apply(); };
    if (fcr) fcr.onchange = () => { filt.crime = fcr.value; apply(); };
    const clear = $("#f-clear"); if (clear) clear.onclick = () => { filt = { open: false, easy: false, crime: "" }; apply(); };
    apply();
  }

  const TABS = ["briefing", "evidence", "suspects", "talk", "board", "objectives"];
  async function caseView(id, tab, sub, keepScroll) {
    const c = cases.find((x) => x.id === id);
    if (!c) return (location.hash = "#/");
    if (!cur || cur.c.id !== id) await load(c);
    document.title = c.title + " · Detective Duo";
    const { st } = cur;
    if (!st.s.keys.length && !Object.keys(st.s.read).length && !st.s.ev?.start) { record("start"); st.save(); }
    liveCase();
    const n = solvedCount(c), t = c.objectives.length, closed = n === t;
    const syncCode = tab === "sync" ? sub : null, liveCode = tab === "live" ? sub : null;
    if (syncCode || liveCode) tab = "briefing";
    tab = TABS.includes(tab) ? tab : "briefing";
    const unread = cur.docs.filter((d) => held(d) && !st.s.read[d.id]).length;
    const newQs = c.suspects.reduce((a, _, i) => a + askable(i).length, 0);
    const pip = (k) => (k ? ` <b class="pip dot" title="${k} new"><span class="sr">${k} new</span></b>` : "");
    const shownTab = tab === "talk" ? "suspects" : tab;
    const TAB_UI = [["briefing", icon("briefing"), "Briefing", ""], ["evidence", icon("evidence"), "Evidence", pip(unread)], ["suspects", icon("suspects"), "Suspects", pip(newQs)], ["board", icon("board"), "Board", ""], ["objectives", icon("goals"), "Goals", ""]];
    app.innerHTML = `
      <header class="casehead${tab === "talk" ? " compact" : ""}">
        <div class="topline"><a class="back" href="#/">← Archive</a><span class="topright"><button class="btn small nbbtn" id="nbopen" aria-label="Notebook" aria-pressed="false">${icon("notebook")}<span class="lbl"> Notebook</span></button><button class="btn small" id="share" aria-label="Play together">${icon("share")}<span class="lbl"> Play together</span></button><span class="caseno">CASE No. ${esc(c.caseNo || "")}</span></span></div>
        <h1>${esc(c.title)}</h1><p class="meta">${esc(c.tagline)}</p>
        <div class="progress"><ol class="steps">${c.objectives.map((_, i) => `<li class="${i < n ? "on" : ""}" title="Objective ${i + 1}"></li>`).join("")}</ol>
          <span class="meta">${closed ? "CASE CLOSED" : `${n} of ${t}<span class="l-long"> objectives</span> solved`}</span>${closed ? "" : `<button type="button" class="rolechip ${role() === "solo" ? "solo" : ""}" id="rolechip" aria-label="Playing ${role() === "solo" ? "solo" : `as Detective ${role()}`}. Change how you're playing">${role() === "solo" ? `<span class="l-long">Playing solo</span><span class="l-short">Solo</span>` : `<span class="l-long">Playing as Detective ${role()}</span><span class="l-short">Detective ${role()}</span>`}<span class="caret" aria-hidden="true">▾</span></button>`}</div>
      </header>
      <nav class="tabs" aria-label="Case sections">${TAB_UI.map(([k, ic, l, pp]) => `<a href="#/${id}/${k}" class="${k === shownTab ? "on" : ""}"><span class="ti" aria-hidden="true">${ic}</span><span class="tl">${l}</span>${pp}</a>`).join("")}</nav>
      <div class="wrap callbar" id="callbar"></div>
      <main class="wrap rise ${tab === "board" ? "wide" : ""}" id="pane"></main>
      <footer class="casefoot"><span>Progress is saved on this device. Live play also syncs it with your partner.</span></footer>`;
    $("#share").onclick = () => openSync();
    $("#nbopen").onclick = toggleNotebook; syncNbBtns();
    if ($("#rolechip")) $("#rolechip").onclick = () => openMode(true);
    const pane = $("#pane");
    ({ briefing, evidence, suspects, board, objectives }[tab] || ((p) => talkView(p, +sub)))(pane);
    if (!keepScroll) scrollTo(0, 0);
    callbar(); liveChip(); liveDrain(); shareScreen();
    if (showCard) { renderShowCard(); if (showCard.go) showCardAct(); }
    if (tab === "objectives" && sub === "accuse") { history.replaceState(null, "", `#/${id}/objectives`); if (n < t && isAccuse(n)) openAccuse(n); }
    if (liveCode) { history.replaceState(null, "", `#/${id}/briefing`); openSync(); liveJoinUI(liveCode); }
    else if (syncCode) openSync(syncCode);
    else if (!closed && !st.s.modeSet && !n && !st.s.keys.length && !Object.keys(st.s.read).length) openMode(false);
  }

  // ---------- "How are you playing?" screen, shown when a case is first opened ----------
  function openMode(fromChip) {
    const { c, st } = cur, cur0 = role();
    document.getElementById("mode")?.remove();
    const OPTS = [["solo", "Solo", "You read every file yourself."], ["A", "Detective A", "Two of you, two phones. You hold half the files."], ["B", "Detective B", "Two of you, two phones. You hold the other half."]];
    const el = document.createElement("div");
    el.className = "reader"; el.id = "mode";
    el.innerHTML = `<div class="reader-bg"></div><div class="reader-box mode-box" role="dialog" aria-modal="true" aria-labelledby="mode-h">
      <p class="caseno">CASE No. ${esc(c.caseNo || "")}</p><h3 id="mode-h">How are you playing?</h3><p class="meta">${esc(c.title)}</p>
      <div class="duo-opts" role="radiogroup" aria-label="How are you playing?">${OPTS.map(([k, t, d]) => `<button type="button" class="duo-opt ${fromChip && cur0 === k ? "on" : ""}" role="radio" aria-checked="${fromChip && cur0 === k}" data-role="${k}"><b>${t}</b><span>${d}</span></button>`).join("")}</div>
      <p class="meta mode-note">Playing as a pair? One picks A, the other B. You each read your files aloud and solve it together. You can change this later from the header.</p></div>`;
    const done = (r) => { document.removeEventListener("keydown", onKey); el.remove(); st.s.role = r; st.s.modeSet = true; st.save(); route(true); };
    const onKey = (e) => { if (e.key === "Escape") done(fromChip ? cur0 : "solo"); };
    el.querySelectorAll(".duo-opt").forEach((b) => (b.onclick = () => done(b.dataset.role)));
    el.querySelector(".reader-bg").onclick = () => done(fromChip ? cur0 : "solo");
    document.addEventListener("keydown", onKey);
    el._off = () => document.removeEventListener("keydown", onKey);
    document.body.appendChild(el);
    el.querySelector(".duo-opt").focus();
  }

  function briefing(p) {
    const { c, payloads, st } = cur;
    const last = payloads[c.objectives.length - 1];
    let stats = "";
    if (last) {
      const lies = cur.talks.flat().filter((it) => it.lie).length;
      const cracked = Object.values(st.s.talk).reduce((a, T) => a + Object.keys(T.cracked).length, 0);
      const read = cur.docs.filter((d) => held(d) && st.s.read[d.id]).length, held0 = cur.docs.filter(held).length;
      const { score } = grade();
      if (st.s.score !== score) { st.s.score = score; st.save(); }
      stats = `<div class="rank recap"><b>Your casework</b><span>Files read ${read}/${held0}</span><span>Lies cracked ${cracked}/${lies}</span><span>Connections ${st.s.board.links.length}/${cur.links.length}</span></div>`;
    }
    const done = !!last;
    const gi = payloads.length, go = c.objectives[gi];
    // ink: solved assignments are crossed out in red pen, newly solved ones are drawn in
    const T = c.objectives.length, fresh = Math.max(0, gi - (+st.s.inked || 0));
    const TICK = `<svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13.5 9 19 21 5"/></svg>`;
    const doneList = gi ? `<ol class="donelist">${c.objectives.slice(0, gi).map((o, k) => {
      const isNew = k >= gi - fresh, d = isNew ? ` style="--d:${0.4 + (k - (gi - fresh)) * 0.7}s"` : "";
      return `<li class="${isNew ? "fresh" : ""}"${d}><span class="q"><span class="strike">${esc(o.q)}</span></span><span class="pen">${st.s.typed[k] ? esc(st.s.typed[k]) : "solved"} ${TICK}</span></li>`;
    }).join("")}</ol>` : "";
    const nextCard = `<section class="next slip">${doneList}${done ? `<span class="kick">All ${T} objectives solved</span>` : `<span class="kick">Objective ${gi + 1} of ${T}</span><p>${esc(go.q)}</p>
      <div class="next-actions"><a class="btn" href="#/${c.id}/evidence">Open the evidence box →</a>${isAccuse(gi) ? `<a class="btn ghost accuse-link" href="#/${c.id}/objectives/accuse">Make your accusation</a>` : `<a class="btn ghost" href="#/${c.id}/objectives">Answer it</a>`}</div>`}</section>`;
    const note = gi === T - 1 ? "One left. Finish it." : `${gi} of ${T} down.${gi === 1 ? " Keep pulling the thread." : gi * 2 >= T ? " Past halfway." : ""}`;
    const margin = gi && !done ? `<p class="pen margin${fresh ? " fresh" : ""}">${note}</p>` : "";
    if (fresh) { st.s.inked = gi; st.save(); }
    const today = new Date(new Date().setFullYear(2024)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const welcome = cur.back && !done ? welcomeCard(gi) : "";
    const firstRead = !st.s.briefed && !done;
    if (firstRead) { st.s.briefed = true; st.save(); }
    p.innerHTML = welcome + `<div class="dossier"><div class="leftcol"><aside class="facts">${c.victimPhoto ? `<img class="victim" src="${esc(c.victimPhoto)}" alt="${esc(c.facts?.[0] ? `${c.facts[0].k}: ${c.facts[0].v}` : "The victim")}">` : ""}
        <h3>Case summary</h3><dl>${(c.facts || []).map((f) => `<dt>${esc(f.k)}</dt><dd>${esc(f.v)}</dd>`).join("")}</dl></aside>${nextCard}</div>
      <article class="memo${firstRead ? " reveal" : ""}" aria-label="The case">
        <span class="stampx" aria-hidden="true">${done ? "Closed" : "Reopened"}</span>
        <h2 class="memo-h">Memorandum</h2>
        <dl class="memo-meta"><dt>To</dt><dd>${role() === "solo" ? "Investigator on duty" : `Detective ${role()}`}</dd><dt>From</dt><dd>Cold Case Unit</dd><dt>Date</dt><dd>${today}</dd><dt>Re</dt><dd>${esc(c.title)}</dd>
          <dt>Encl.</dt><dd>${c.docs0.length} files · ${c.suspects.length} suspects · ${c.objectives.length} objectives</dd></dl>${margin}
        <div class="prose">${c.briefing}</div></article></div>` +
      (last ? `<div class="closed-box"><h2>Case Closed</h2>${last.epilogue}${gradeHtml()}${stats}${shareHtml()}${caseStory()}</div>` : "");
    if ($("#wb-x")) $("#wb-x").onclick = () => { cur.back = 0; $(".welcome")?.remove(); };
    if ($("#share-result")) $("#share-result").onclick = shareResult;
  }

  // ---------- the "we solved it" card: what happened, with nothing that gives the case away ----------
  // ---------- how we did: when each thing happened, and which detective did it ----------
  // st.s.ev = { "start" | "o<objective>" | "x<suspect>:<question>": [time, "A" | "B" | ""] }
  const isEvent = (k) => /^(start|o\d{1,2}|x\d{1,2}:[\w-]{1,40})$/.test(k);
  function record(k) { const ev = (cur.st.s.ev ||= {}); ev[k] ||= [Date.now(), role() === "solo" ? "" : role()]; }
  const eventsOut = () => Object.entries(cur.st.s.ev || {}).map(([k, [t, who]]) => [k, t, who]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  // the earlier time wins, so both phones end up telling the same story
  function eventsIn(list) {
    const ev = (cur.st.s.ev ||= {});
    for (const [k, t, who] of list || []) if (isEvent(k) && Number.isFinite(t) && !(ev[k] && ev[k][0] <= t)) ev[k] = [t, who === "A" || who === "B" ? who : ""];
  }
  function span(ms) {
    const min = Math.round(ms / 6e4);
    return min < 1 ? "under a minute" : min < 90 ? `${min} min` : min < 36 * 60 ? plural(Math.round(min / 60), "hour") : plural(Math.round(min / 1440), "day");
  }
  function howHtml() {
    const { c, st } = cur, ev = st.s.ev || {};
    if (!ev["o" + (c.objectives.length - 1)]) return ""; // closed before this was kept
    const rows = (st.s.accused || []).map((t) => [t, "A wrong accusation"]);
    for (const [k, [t, who]] of Object.entries(ev)) {
      const by = who ? `Det. ${who}` : "You";
      if (k === "start") rows.push([t, "The file was opened"]);
      else if (k[0] === "o") rows.push([t, +k.slice(1) === c.objectives.length - 1 ? "Case closed" : `${by} solved objective ${+k.slice(1) + 1}`]);
      else { const s = c.suspects[+k.slice(1).split(":")[0]]; if (s) rows.push([t, `${by} broke ${s.name}’s story`]); }
    }
    rows.sort((a, b) => a[0] - b[0]);
    const from = ev.start?.[0];
    return `<section class="howwe" aria-label="How the case went"><h3>How ${role() === "solo" ? "you" : "we"} did${from ? ` <small>${span(rows.at(-1)[0] - from)}, first file to closed</small>` : ""}</h3>
      <ol>${rows.map(([t, text]) => `<li><time>${from ? "+" + span(Math.max(0, t - from)) : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</time><span>${esc(text)}</span></li>`).join("")}</ol></section>`;
  }

  const hintCount = (i) => Math.max(+cur.st.s.hinted[i] || 0, +cur.st.s.teamHints?.[i] || 0);
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  // what the case cost: [what, points] for each thing
  function grade() {
    const { c, st } = cur, s = st.s, off = [];
    const hints = c.objectives.reduce((a, _, i) => a + hintCount(i), 0), wrong = (s.accused || []).length;
    const missed = cur.talks.reduce((a, list, si) => a + list.filter((it) => it.lie && !s.talk[si]?.cracked[it.id]).length, 0);
    if (hints) off.push([plural(hints, "hint"), 5 * hints]);
    if (wrong) off.push([plural(wrong, "wrong accusation"), 10 * wrong]);
    if (missed) off.push([`${plural(missed, "lie")} never cracked`, 5 * missed]);
    if (s.verdict === 2) off.push(["a narrow conviction", 10]);
    if (s.verdict && extra("scene") && !s.night?.done) off.push(["the night never put in order", 5]); // closed since the night was added
    return { off, score: Math.max(0, 100 - off.reduce((a, [, n]) => a + n, 0)) };
  }
  function gradeHtml() {
    const { off, score } = grade(), [, name, colour] = shieldFor(score);
    return `<section class="grade" aria-label="Your rating"><p class="shield big ${colour}">${name}</p><p class="score">${score} out of 100</p>
      ${off.length ? `<ul>${off.map(([what, n]) => `<li><span>${esc(what)}</span><b>−${n}</b></li>`).join("")}</ul>` : "<p>Nothing taken off. A clean case.</p>"}</section>`;
  }
  function resultText() {
    const { c, st } = cur;
    const hints = c.objectives.reduce((a, _, i) => a + hintCount(i), 0), wrong = (st.s.accused || []).length;
    const lies = Object.values(st.s.talk).reduce((a, T) => a + Object.keys(T.cracked).length, 0);
    return `🔍 Detective Duo: ${c.title} Case closed.\n${[role() === "solo" ? "Solved solo" : "Solved as a pair", hints ? plural(hints, "hint") : "no hints", plural(lies, "lie") + " cracked", wrong ? plural(wrong, "wrong accusation") : "right first time", st.s.night?.done ? "night reconstructed" : "", st.s.verdict === 3 ? "airtight case" : st.s.verdict === 2 ? "narrow conviction" : "", shieldFor(grade().score)[1].toLowerCase()].filter(Boolean).join(" · ")}`;
  }
  const resultLink = () => location.origin + location.pathname + `#/${cur.c.id}`;
  const shareHtml = () => (extra("scene") ? `<button type="button" class="callbtn seehow" id="see-how"><b>See how it happened</b><span>The case replayed, clue by clue</span></button>` : "") + howHtml() + `<section class="result" aria-label="Share your result"><p class="result-text">${esc(resultText())}</p><button class="btn gold" type="button" id="share-result">${icon("share")} Share ${role() === "solo" ? "my" : "our"} result</button></section>`;
  async function shareResult() {
    const text = resultText(), url = resultLink();
    if (navigator.share) {
      try { return await navigator.share({ text, url }); }
      catch (e) { if (e.name === "AbortError") return; } // they closed the share menu; anything else falls through to copying
    }
    copyText(`${text}\n${url}`, "Result copied. Paste it to a friend.");
  }

  // "Where were we?": what's waiting since last time, for players who come back after a break
  function welcomeCard(gi) {
    const { c, st } = cur, days = Math.floor((Date.now() - cur.back) / 864e5);
    const when = days >= 2 ? `${days} days` : days === 1 ? "a day" : "a few hours";
    const unread = cur.docs.filter((d) => held(d) && !st.s.read[d.id]).length;
    const asks = c.suspects.map((s, i) => [s.name, askable(i).length]).filter(([, n]) => n);
    const names = asks.map(([n]) => n.split(/\s+/).pop()), nameList = names.length > 2 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names.join(" and ");
    const pins = Object.keys(st.s.board.pins).length, notes = (st.s.notebook || "").trim();
    const items = [];
    if (gi) items.push(`<li><span>Last solved</span>Objective ${gi}: ${esc(c.objectives[gi - 1].q)} <b class="pen">${esc(st.s.typed[gi - 1] || "solved")}</b></li>`);
    items.push(`<li><span>Up now</span>Objective ${gi + 1}: ${esc(c.objectives[gi].q)}</li>`);
    if (unread) items.push(`<li><span>To read</span><a href="#/${c.id}/evidence">${unread} file${unread > 1 ? "s" : ""} you haven’t opened</a></li>`);
    if (asks.length) items.push(`<li><span>To ask</span><a href="#/${c.id}/suspects">New questions for ${esc(nameList)}</a></li>`);
    if (notes) items.push(`<li><span>Your notes</span><button class="link" type="button" id="wb-nb">${notes.split("\n").filter((l) => l.trim()).length} lines in the notebook</button></li>`);
    else if (pins) items.push(`<li><span>Your board</span><a href="#/${c.id}/board">${pins} pin${pins > 1 ? "s" : ""}, ${st.s.board.links.length} connection${st.s.board.links.length === 1 ? "" : "s"}</a></li>`);
    setTimeout(() => { if ($("#wb-nb")) $("#wb-nb").onclick = toggleNotebook; });
    return `<section class="welcome" aria-label="Where were we?"><button class="wb-x" id="wb-x" type="button" aria-label="Dismiss">✕</button>
      <span class="kick">Where were we?</span><p class="wb-when">Welcome back, Detective${role() === "solo" ? "" : " " + role()}. It’s been ${when}.</p><ul>${items.join("")}</ul></section>`;
  }
  // the end of a case: how you got there, objective by objective, plus the lies you broke and the threads you found
  function caseStory() {
    const { c, st, payloads } = cur;
    const steps = c.objectives.map((o, i) => `<li><span class="cs-n">${i + 1}</span><div><p class="cs-q">${esc(o.q)}</p><p class="cs-a"><b class="pen">${esc(st.s.typed[i] || "solved")}</b></p>${payloads[i]?.msg ? `<p class="cs-m">${esc(payloads[i].msg)}</p>` : ""}</div></li>`).join("");
    const cracks = [];
    c.suspects.forEach((s, si) => { const T = st.s.talk[si]; if (T) T.log.filter((m) => m.t === "c").forEach((m) => cracks.push(`<li><b>${esc(s.name)}</b> “${esc(m.text)}”</li>`)); });
    const links = st.s.board.links.map((k) => cur.links.find((l) => l.a + "|" + l.b === k)).filter(Boolean);
    const lbl = (r) => esc(r.slice(2));
    return `<section class="story"><h3>How you solved it</h3><ol class="cs-steps">${steps}</ol>
      ${cracks.length ? `<h4>The lies you broke</h4><ul class="cs-list">${cracks.join("")}</ul>` : ""}
      ${links.length ? `<h4>Threads on your board</h4><ul class="cs-list">${links.map((l) => `<li><b>${lbl(l.a)} ↔ ${lbl(l.b)}</b> ${esc(l.text)}</li>`).join("")}</ul>` : ""}</section>`;
  }

  let filter = "All", query = "";
  function evidence(p) {
    const { docs, st } = cur;
    const groups = ["All", ...new Set(docs.map((d) => GROUPS[d.kind] || "Other"))];
    p.innerHTML = labBtn() + `<h2 class="sect"><span class="tape">Evidence Box</span> <span class="meta">${docs.filter((d) => held(d) && st.s.read[d.id]).length} of ${docs.filter(held).length} read${role() === "solo" ? "" : ` · ${docs.filter((d) => !held(d)).length} with Detective ${other()}`}</span></h2>
      <div class="tools"><input id="q" type="search" placeholder="Search the files…" value="${esc(query)}">
      <div class="chips">${groups.map((g) => `<button class="chip ${g === filter ? "on" : ""}" data-g="${g}">${g}</button>`).join("")}</div></div><div id="files" class="files"></div>`;
    const draw = () => {
      const q = query.toLowerCase();
      const list = docs.filter((d) => (filter === "All" || GROUPS[d.kind] === filter) && (!q || (d.title + (held(d) ? " " + docText(d) : "")).toLowerCase().includes(q)));
      list.sort((a, b) => b.stage - a.stage || held(b) - held(a));
      const multi = new Set(list.map((d) => d.stage)).size > 1;
      const flag = (d) => notesOn(d.id).map(([who, [, text]]) => `<span class="notetag">${who === me() ? "You" : who === "S" ? "Note" : `Detective ${who}`}: ${esc(text)}</span>`).join("");
      const head = (d, k) => multi && (k === 0 || list[k - 1].stage !== d.stage) ? `<h3 class="batch">${d.stage ? `Unlocked by objective ${d.stage}` : "Original case file"}</h3>` : "";
      $("#files").innerHTML = list.length ? list.map((d, k) => head(d, k) + (!held(d) ? `
        <button class="file locked" data-id="${d.id}" aria-label="${esc(d.title)}, held by Detective ${d.owner}"><span class="exno" aria-hidden="true">${String(cur.docs.indexOf(d) + 1).padStart(2, "0")}</span>
          <span class="ico">${icon("lock")}</span>
          <span class="ft"><b>${esc(d.title)}</b><small>${KIND[d.kind] || ""} · held by Detective ${d.owner}${partner() ? " · tap to ask for it" : ""}</small>${flag(d)}</span></button>` : `
        <button class="file ${d.kind} ${st.s.read[d.id] ? "read" : "unread"}" data-id="${d.id}">
          <span class="exno" aria-hidden="true">${String(cur.docs.indexOf(d) + 1).padStart(2, "0")}</span>${icoOf(d)}
          <span class="ft"><b>${markIn(d.title, q)}</b><small>${KIND[d.kind] || ""} · ${d.meta}</small>${snip(d, q)}${flag(d)}</span>
          ${st.s.read[d.id] ? '<svg class="tick seen" viewBox="0 0 24 24" aria-label="read"><path d="M3 13.5 9 19 21 5"/></svg>' : '<span class="new">NEW</span>'}</button>`)).join("") : `<p class="meta">Nothing matches.</p>`;
    };
    draw();
    $("#q").oninput = (e) => { query = e.target.value; draw(); };
    p.querySelectorAll(".chip").forEach((b) => (b.onclick = () => { filter = b.dataset.g; evidence(p); }));
    $("#files").onclick = (e) => { const f = e.target.closest(".file"); if (!f) return; if (f.classList.contains("locked")) {
        const d = cur.docs.find((x) => x.id === f.dataset.id), p = partner();
        if (!p || !d) return flash(partnerMsg());
        return liveSend("ask", d, `Asked ${pWho(p)} to show you "${d.title}"`);
      }
      openDoc(f.dataset.id, query); };
  }
  const plainCache = new Map();
  function docText(d) {
    if (!plainCache.has(d.id)) { const t = document.createElement("template"); t.innerHTML = d.body.replace(/<\/(p|li|td|th|tr|h\d|div|dd|dt|figcaption)>|<br\s*\/?>/gi, "$& "); plainCache.set(d.id, t.content.textContent.replace(/\s+/g, " ").trim()); }
    return plainCache.get(d.id);
  }
  function markIn(t, q) {
    const i = q ? t.toLowerCase().indexOf(q) : -1;
    return i < 0 ? esc(t) : esc(t.slice(0, i)) + "<mark>" + esc(t.slice(i, i + q.length)) + "</mark>" + esc(t.slice(i + q.length));
  }
  function snip(d, q) {
    if (!q || !held(d)) return "";
    const t = docText(d), i = t.toLowerCase().indexOf(q);
    if (i < 0) return "";
    let a = Math.max(0, i - 50), b = Math.min(t.length, i + q.length + 70);
    if (a) a = t.indexOf(" ", a) + 1 || a;
    if (b < t.length) b = t.lastIndexOf(" ", b) > i + q.length ? t.lastIndexOf(" ", b) : b;
    return `<span class="snip">${a ? "…" : ""}${markIn(t.slice(a, b), q)}${b < t.length ? "…" : ""}</span>`;
  }

  // ---------- suspects hub ----------
  function suspects(p) {
    const { c, st } = cur;
    p.innerHTML = `<h2 class="sect"><span class="tape">Suspects &amp; Interviews</span></h2>
      <p class="meta">Question them, and when they lie, <b>present evidence</b> to break them. New questions appear as the case opens up.</p><div class="cards lineup">` +
      c.suspects.map((s, i) => {
        const T = talkState(i), q = askable(i).length, out = st.s.cleared[i];
        const lies = cur.talks[i].filter((it) => it.lie), done = lies.filter((it) => T.cracked[it.id]).length;
        const plate = plateOf(s.name);
        return `<div class="card sus ${out ? "out" : ""}" style="--h:${(i * 47 + 18) % 360}">
          <a class="sus-open" href="#/${c.id}/talk/${i}" aria-label="Interview ${esc(s.name)}">
            <span class="mug" aria-hidden="true">${s.photo ? `<img src="${esc(s.photo)}" alt="" loading="lazy">` : '<svg viewBox="0 0 64 64"><circle cx="32" cy="24" r="12"/><path d="M8 64c2-18 14-24 24-24s22 6 24 24z"/></svg>'}<span class="placard">${esc(plate)}<small>${esc(c.caseNo || "")}-${String(i + 1).padStart(2, "0")}</small></span>${out ? '<span class="cleared">Cleared</span>' : ""}</span>
            <div class="who"><h3>${esc(s.name)}</h3><p class="role">${esc(s.role)}</p></div>
            <span class="status">${q ? `<b class="pip">${q}</b> new question${q > 1 ? "s" : ""}` : "No new questions"}${done ? ` · <span class="ok">${done} lie${done > 1 ? "s" : ""} cracked</span>` : ""}</span>
            <span class="chev" aria-hidden="true">›</span>
          </a>
          <p class="note">${esc(s.note)}</p>
          <div class="row"><a class="btn small gold" href="#/${c.id}/talk/${i}" tabindex="-1" aria-hidden="true">Interview</a></div>
          <button class="clr" type="button" data-i="${i}" aria-pressed="${out ? "true" : "false"}" aria-label="${out ? `Put ${esc(s.name)} back on the list` : `Rule out ${esc(s.name)}`}">${out ? `${icon("check")} Cleared` : "Rule out"}</button></div>`;
      }).join("") + `</div>`;
    p.onclick = (e) => { const b = e.target.closest("button[data-i]"); if (!b) return; st.s.cleared[b.dataset.i] = !st.s.cleared[b.dataset.i]; st.save(); suspects(p); };
  }

  // ---------- interview ----------
  // Putting things into this phone's transcript, whether your partner did them live or they came in a progress code.
  // Each returns false if it was already there. `by` is the detective's letter, when known.
  const openTalk = (si) => { const T = talkState(+si); if (!T.log.length) T.log.push({ t: "n", text: cur.c.suspects[si].intro }); return T; };
  function hear(si, it, by) {
    if (talkState(+si).asked[it.id]) return false;
    const T = openTalk(si); T.asked[it.id] = true; T.log.push({ t: "q", text: it.q, by }, { t: "a", text: it.a });
    // the one who didn't ask is the one who was watching
    if (it.tell && (role() === "solo" || (by && by !== role()))) T.log.push({ t: "tell", text: it.tell, solo: role() === "solo" });
    return true;
  }
  function hearMiss(si, doc, k, by) {
    const file = cur.docs.find((f) => f.id === doc);
    if (!file || !isSuspect(si) || talkState(+si).miss?.[doc] !== undefined) return false;
    const T = openTalk(si); (T.miss ||= {})[doc] = k; T.log.push({ t: "p", text: file.title, by }, ...missLines(+si, k, file));
    return true;
  }
  function hearCrack(si, it, by, doc) {
    if (!it.lie || talkState(+si).cracked[it.id]) return false;
    hear(si, it, by);
    const T = openTalk(si), file = doc && cur.docs.find((f) => f.id === doc);
    if (file) T.log.push({ t: "p", text: file.title, by });
    T.cracked[it.id] = true; T.log.push({ t: "c", text: it.lie.crack });
    return true;
  }
  // ---------- put what one suspect said to another ----------
  // a quote is "<suspect>:<question>", with "!" on the end when it's their broken lie being quoted
  const QUOTE_OFF = ["That's their story. It isn't mine.", "They would say that, wouldn't they?", "I can't speak for what other people tell you.", "Ask them how they'd know."];
  const isQuote = (k) => typeof k === "string" && /^\d{1,2}:[\w-]{1,40}!?$/.test(k) && isSuspect(k.split(":")[0]);
  function quoteSource(k) {
    const [si, rest] = k.split(":"), crack = rest.endsWith("!"), id = rest.replace("!", "");
    const it = cur.talks[+si]?.find((x) => x.id === id);
    return it && (crack ? it.lie && talkState(+si).cracked[id] : talkState(+si).asked[id]) ? { si: +si, id, crack, it } : null;
  }
  // returns "crack:<lie>" when it broke a lie, true when it was said, false when it couldn't be
  function hearQuote(to, k, by) {
    if (!isQuote(k) || !isSuspect(String(to))) return false;
    const src = quoteSource(k), T = openTalk(to);
    if (!src || src.si === +to || T.quoted?.[k]) return false;
    const said = src.crack ? src.it.lie.crack : src.it.a, short = said.replace(/^\([^)]*\)\s*/, "").split(/(?<=[.!?])\s/)[0].slice(0, 160);
    const who = cur.c.suspects[src.si].name.split(/\s+/).pop().replace(/[^\p{L}'-]/gu, "");
    T.log.push({ t: "q", text: `${who} told us: "${short}"`, by });
    const q = cur.quotes.find((x) => x.f === src.si && x.id === src.id && !!x.c === src.crack && x.t === +to);
    if (!q) { T.log.push({ t: "a", text: nthOf(QUOTE_OFF, to) }); (T.quoted ||= {})[k] = 1; return true; }
    T.log.push({ t: "a", text: q.text });
    const lie = q.b && cur.talks[+to].find((x) => x.id === q.b);
    if (lie && !T.cracked[lie.id]) {
      if (!T.asked[lie.id]) { T.log.push({ t: "n", text: "That lands, but they haven't told you that part of their story yet. Ask them about it, then put this to them again." }); return true; }
      T.cracked[lie.id] = true; T.log.push({ t: "c", text: lie.lie.crack });
      (T.quoted ||= {})[k] = 1; return "crack:" + lie.id;
    }
    (T.quoted ||= {})[k] = 1; return true;
  }
  const quotesOut = () => Object.entries(cur.st.s.talk).flatMap(([si, T]) => Object.keys(T.quoted || {}).map((k) => [+si, k])).sort();
  function openQuote(k) {
    const src = quoteSource(k); if (!src) return;
    const others = cur.c.suspects.map((s, i) => [s, i]).filter(([, i]) => i !== src.si);
    const el = sheet("Put it to someone", `<p class="acc-kick">Put it to someone</p><h2>Who should hear this?</h2><p class="acc-q">“${esc((src.crack ? src.it.lie.crack : src.it.a).slice(0, 200))}”</p>
      <div class="qto">${others.map(([s, i]) => `<button type="button" class="qto-b" data-to="${i}"${talkState(i).quoted?.[k] ? " disabled" : ""}>${s.photo ? `<img src="${esc(s.photo)}" alt="">` : ""}<b>${esc(s.name)}</b><small>${talkState(i).quoted?.[k] ? "Already heard it" : esc(s.role)}</small></button>`).join("")}</div>`);
    el.querySelectorAll(".qto-b").forEach((b) => (b.onclick = () => {
      const to = +b.dataset.to, by = role() === "solo" ? undefined : role(), r = hearQuote(to, k, by);
      if (!r) return;
      if (String(r).startsWith("crack:")) { record(`x${to}:${r.slice(6)}`); freshCrack = true; flash("Breakthrough! Their story just changed."); }
      cur.st.save(); liveSay(to, { qt: k }); closeSheet();
      location.hash = `#/${cur.c.id}/talk/${to}`;
    }));
  }

  // good cop, bad cop: each detective gets one approach per suspect, and the right one gets something off the record
  // what the detective says: a different line for each suspect and detective, the same one on both phones
  const TONES = {
    soft: ["Go easy", ["Take your time. Nobody here is in a hurry.", "We're not here to trip you up. Tell it how you remember it.", "It's been a long while. Start wherever you like.", "That must have been a hard night. How are you holding up?", "Off the top of your head is fine. We're only listening.", "You look like someone who's been waiting to be asked properly."]],
    hard: ["Press hard", ["Cut the act. We've read the file.", "Somebody in this story is lying, and you're high on the list.", "We've got all night, and you're running out of versions.", "Don't give us the polite one. Give us what happened.", "You can tell us now, or we can read it out for you.", "Funny how your memory fails right where it matters."]]
  };
  const toneLine = (si, tone, key) => TONES[tone][1][(+si + (key[0] === "B" ? 3 : 0) + (key[1] ? 1 : 0)) % TONES[tone][1].length];
  // a second round opens once you've caught them out, or the case has moved on
  const secondRound = (si) => !!cur.round2[si] && (cur.payloads.length >= 2 || Object.keys(talkState(+si).cracked).length > 0);
  // the approach a detective still has with this suspect: "A", then "A2" once there's a second round
  const toneKey = (si, who) => (!talkState(+si).tones?.[who] ? who : secondRound(si) && !talkState(+si).tones[who + "2"] ? who + "2" : "");
  function hearTone(si, tone, key, by) {
    if (!isSuspect(si) || !/^[ABS]2?$/.test(key) || !Object.hasOwn(TONES, tone)) return false;
    const cop = key[1] ? cur.round2[si] : cur.c.suspects[si].cop;
    if (!cop || talkState(+si).tones?.[key]) return false;
    const T = openTalk(si), opens = tone === cop.opens && !Object.entries(T.tones || {}).some(([k, v]) => v === tone && !k[1] === !key[1]);
    (T.tones ||= {})[key] = tone;
    T.log.push({ t: "q", text: toneLine(si, tone, key), by }, { t: "a", text: cop[tone] });
    if (opens) T.log.push({ t: "o", text: cop.extra });
    return true;
  }
  // what a suspect does with a file that breaks nothing: -1 already conceded, -2 nothing asked yet, else which brush-off
  const CONCEDED = ["You've already made that point.", "Yes, you got me on that one. Move along.", "We've been over that. I gave you your answer."];
  const UNASKED = ["They glance at it, unbothered. You haven't asked them anything yet that it contradicts. Try a few questions first.", "They shrug. Nothing they've told you so far clashes with it. Get them talking first.", "It doesn't land. Ask them more, then see what they've said that this breaks."];
  const nthOf = (list, si) => list[(+si + Object.keys(talkState(+si).miss || {}).length) % list.length];
  const GROUP = { photo: 0, ledger: 1, form: 1, list: 1, log: 1, map: 1, letter: 2, memo: 2, news: 2, report: 3, transcript: 3 };
  // what they say to this file: a line about that very file, else about its kind (once), else a brush-off
  function reaction(si, file, k) {
    const S = cur.c.suspects[si], own = file && cur.reacts[si]?.[file.title], kind = file && S.about?.[GROUP[file.kind]];
    if (own) return own;
    if (kind && !talkState(+si).log.some((m) => m.text === kind)) return kind;
    return (S.deflect || [])[k] || "That means nothing to me.";
  }
  // the entries a file that breaks nothing adds to the transcript
  function missLines(si, k, file) {
    if (k === -1) return [{ t: "a", text: nthOf(CONCEDED, si) }];
    const out = [{ t: "a", text: reaction(si, file, k === -2 ? 0 : k) }];
    if (k === -2) out.push({ t: "n", text: nthOf(UNASKED, si) });
    return out;
  }
  function freshDeflect(n, T) {
    const used = Array(n).fill(0);
    Object.values(T.miss || {}).forEach((k) => { if (k >= 0 && k < n) used[k]++; });
    const least = Math.min(...used), pool = used.flatMap((u, k) => (u === least ? [k] : []));
    return pool[Math.floor(Math.random() * pool.length)];
  }
  let busy = false, freshCrack = false, talkSi = -1;
  function talkView(p, si, hold = 0) {
    talkSi = +si;
    const { c, st } = cur;
    const S = c.suspects[si];
    if (!S) return (location.hash = `#/${c.id}/suspects`);
    const T = talkState(si);
    const lies = cur.talks[si].filter((it) => it.lie), cracked = lies.filter((it) => T.cracked[it.id]).length;
    if (!T.log.length) { T.log.push({ t: "n", text: S.intro }); st.save(); }
    // the interview is a typed transcript: DET. for the player, the suspect's surname for them
    const SUR = esc(S.name.split(/\s+/).pop().replace(/[^\p{L}'-]/gu, "").toUpperCase() || "SUBJECT");
    const DET = role() === "solo" ? "DET" : `DET ${role()}`;
    const det = (m) => (m.by ? `DET ${m.by}` : DET);
    const spk = (who) => `<b class="spk">${who}:</b> `;
    const quoteBtn = (m) => {
      if (c.suspects.length < 2) return "";
      const it = cur.talks[si].find((x) => (m.t === "c" ? x.lie?.crack : x.a) === m.text);
      return it ? `<button type="button" class="quote-btn" data-k="${si}:${it.id}${m.t === "c" ? "!" : ""}">Put it to…</button>` : "";
    };
    const bubble = (m) => {
      if (m.t === "tell") return `<p class="narr tell"><b>${m.solo ? "You notice" : "Only you noticed"}</b> ${esc(m.text)}</p>`;
      if (m.t === "n") return `<p class="narr">[${esc(m.text)}]</p>`;
      if (m.t === "q") return `<div class="msg me">${spk(det(m))}${esc(m.text)}</div>`;
      if (m.t === "p") return `<div class="msg me ev">${spk(det(m))}<span class="exh">${icon("clip")} Presents exhibit: <b>${esc(m.text)}</b></span></div>`;
      if (m.t === "c") return `<div class="msg them crack${m.fresh ? " fresh" : ""}"><span class="tag">Breakthrough</span>${spk(SUR)}${esc(m.text)}${quoteBtn(m)}</div>`;
      if (m.t === "o") return `<div class="msg them offrec"><span class="tag">Off the record</span>${spk(SUR)}${esc(m.text)}</div>`;
      return `<div class="msg them">${spk(SUR)}${esc(m.text)}${quoteBtn(m)}</div>`;
    };
    const qs = askable(si), approach = S.cop ? toneKey(si, role() === "solo" ? "S" : role()) : "";
    p.innerHTML = `<a class="back" href="#/${c.id}/suspects">← All suspects</a>
      <div class="talkhead">${S.photo ? `<img class="avatar" src="${esc(S.photo)}" alt="">` : ""}<div><h2>${esc(S.name)}</h2><p class="meta">${esc(S.role)}</p>${S.note ? `<p class="claim">${esc(S.note)}</p>` : ""}${cracked ? `<p class="tally"><span class="pips" aria-hidden="true">${"<i class=\"on\"></i>".repeat(cracked)}</span>${cracked} lie${cracked > 1 ? "s" : ""} cracked</p>` : ""}</div></div>
      <div class="tx-head" aria-hidden="true"><span>Transcript of interview</span><span>Subject: ${esc(S.name)}</span></div>
      <div class="chat transcript${freshCrack ? " shake" : ""}" id="chat" aria-live="polite" style="--spk:${Math.max(S.name.split(/\s+/).pop().length, DET.length) + 1}ch">${T.log.slice(0, T.log.length - hold).map((m, k) => bubble(freshCrack && k === T.log.length - 1 ? { ...m, fresh: true } : m)).join("")}</div>
      <div class="ask">
        ${approach ? `<div class="cop"><h4>${approach[1] ? "A second go" : "Your approach"} <small>${approach[1] ? "Something has changed. Try them again." : role() === "solo" ? "Read the room." : "One each. Try different ones."}</small></h4><div class="cop-row">${Object.entries(TONES).map(([k, [label]]) => `<button type="button" class="btn cop-btn" data-tone="${k}">${label}</button>`).join("")}</div></div>` : ""}
        <h4>Ask about…</h4>
        ${role() === "solo" ? "" : `<p class="watch">When your partner asks, watch them. Only you will see how they take it.</p>`}
        <div class="qs">${qs.length ? qs.map((it) => `<button class="qbtn" data-id="${it.id}">${esc(it.q)}</button>`).join("") : '<p class="meta">Nothing new to ask yet. Solve more objectives, or present evidence.</p>'}</div>
        <button class="btn present" id="present">${icon("clip")} Present evidence</button>
      </div>`;
    freshCrack = false;
    const chat = $("#chat"); const bottom = () => chat.lastElementChild?.scrollIntoView({ block: "nearest" });
    bottom();
    const type = async () => { chat.insertAdjacentHTML("beforeend", `<div class="msg them typing">${spk(SUR)}<span class="cursor"></span></div>`); bottom(); await sleep(650); $(".typing", chat)?.remove(); };
    const lock = (v) => { busy = v; p.querySelectorAll("button").forEach((b) => (b.disabled = v)); };
    const again = () => { if (location.hash.endsWith(`/talk/${si}`)) talkView($("#pane"), si); };

    p.querySelectorAll(".cop-btn").forEach((b) => (b.onclick = async () => {
      if (busy) return;
      const by = role() === "solo" ? undefined : role(), tone = b.dataset.tone, from = T.log.length;
      if (!approach || !hearTone(si, tone, approach, by)) return;
      st.save(); lock(true); liveSay(si, { q: "~" + tone + (approach[1] || "") });
      chat.insertAdjacentHTML("beforeend", bubble(T.log[from])); bottom();
      await type(); busy = false; again();
    }));
    chat.addEventListener("click", (e) => { const b = e.target.closest(".quote-btn"); if (b && !busy) openQuote(b.dataset.k); });
    p.querySelector(".qs").onclick = async (e) => {
      const b = e.target.closest(".qbtn"); if (!b || busy) return;
      const it = cur.talks[si].find((x) => x.id === b.dataset.id);
      lock(true); T.asked[it.id] = true;
      const by = role() === "solo" ? undefined : role();
      liveSay(si, { q: it.id });
      T.log.push({ t: "q", text: it.q, by }); chat.insertAdjacentHTML("beforeend", bubble({ t: "q", text: it.q, by })); bottom();
      await type(); T.log.push({ t: "a", text: it.a });
      if (it.tell && role() === "solo") T.log.push({ t: "tell", text: it.tell, solo: true });
      st.save(); busy = false; again();
    };
    $("#present").onclick = () => { if (!busy) openPicker(async (title) => {
      lock(true);
      const by = role() === "solo" ? undefined : role(), exhibit = cur.docs.find((d) => d.title === title)?.id;
      T.log.push({ t: "p", text: title, by }); chat.insertAdjacentHTML("beforeend", bubble({ t: "p", text: title, by })); bottom();
      await type();
      const h = await sha(title), lies = cur.talks[si].filter((it) => it.lie);
      const hit = lies.find((it) => T.asked[it.id] && !T.cracked[it.id] && it.lie.proof.includes(h));
      if (hit) { record(`x${si}:${hit.id}`); liveSay(si, { x: hit.id, d: exhibit }); T.cracked[hit.id] = true; freshCrack = true; T.log.push({ t: "c", text: hit.lie.crack }); flash("Breakthrough! They're rattled."); }
      else {
        const k = lies.some((it) => T.cracked[it.id] && it.lie.proof.includes(h)) ? -1
          : lies.some((it) => !T.asked[it.id] && it.lie.proof.includes(h)) ? -2
          : freshDeflect(S.deflect?.length || 1, T);
        const doc = cur.docs.find((d) => d.title === title);
        T.log.push(...missLines(si, k, doc));
        if (doc) { (T.miss ||= {})[doc.id] = k; liveSay(si, { d: doc.id, k }); }
      }
      st.save(); busy = false; again();
    }); };
  }

  // ---------- modal focus management ----------
  const FOCUSABLE = 'button:not([disabled]), textarea, input, select, a[href], [tabindex]:not([tabindex="-1"])';
  let modalOpener = null;
  function modalOpen(root) {
    if (!modalOpener) modalOpener = document.activeElement;
    for (const sel of ["#app", ".audio"]) { const el = $(sel); if (el) el.inert = true; }
    const first = $(FOCUSABLE, $(".reader-box", root));
    if (first) first.focus();
  }
  function modalClose() {
    for (const sel of ["#app", ".audio"]) { const el = $(sel); if (el) el.inert = false; }
    const back = modalOpener; modalOpener = null;
    if (back && back.isConnected) back.focus();
  }
  addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const zm = $("#zoom"), nbk = $("#notebook");
    const open = zm.hidden ? ["#sync", "#picker", "#reader"].map((x) => $(x)).find((el) => !el.hidden) : zm;
    if (!open) return;
    const items = (open === zm ? [...zm.querySelectorAll("button")] : [...open.querySelectorAll(".reader-box " + FOCUSABLE.split(", ").join(", .reader-box "))]
      .concat(open.id === "reader" && !nbk.hidden ? [...nbk.querySelectorAll("textarea, button, input")] : [])).filter((el) => el.offsetParent !== null || el.closest("#zoom"));
    if (!items.length) return;
    const a = items[0], z = items[items.length - 1];
    if (!items.includes(document.activeElement)) { e.preventDefault(); a.focus(); }
    else if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  });

  // ---------- evidence picker (for interviews) ----------
  function openPicker(cb, note, skip) {
    const list = [...cur.docs].filter((d) => d.id !== skip).sort((a, b) => b.stage - a.stage);
    $("#picker-note").textContent = note || "Pick the file that proves them wrong. No pressure: if it doesn't, they'll just shrug it off.";
    $("#picker-list").innerHTML = list.map((d) => held(d) ? `<button class="file" data-t="${esc(d.title)}">${icoOf(d)}<span class="ft"><b>${esc(d.title)}</b><small>${KIND[d.kind] || ""} · ${d.meta}</small></span></button>` : `<button class="file locked" data-locked="1"><span class="ico">${icon("lock")}</span><span class="ft"><b>${esc(d.title)}</b><small>Held by Detective ${d.owner}. They can present it.</small></span></button>`).join("");
    $("#picker").hidden = false; document.body.classList.add("noscroll"); modalOpen($("#picker"));
    $("#picker-list").onclick = (e) => { const f = e.target.closest(".file"); if (!f) return; if (f.dataset.locked) return flash(partnerMsg()); const t = f.dataset.t; closePicker(); cb(t); };
  }
  function closePicker() { $("#picker").hidden = true; document.body.classList.remove("noscroll"); modalClose(); }
  $("#picker").addEventListener("click", (e) => { if (e.target.closest("[data-pclose]")) closePicker(); });

  // ---------- evidence board ----------
  function board(p) {
    const { c, st, docs } = cur;
    const B = st.s.board;
    const items = [...docs.map((d) => ({ ref: "d:" + d.title, label: d.title, ico: ICON(d.kind), img: held(d) ? d.thumb : undefined })), ...c.suspects.map((s) => ({ ref: "s:" + s.name, label: s.name, ico: icon("user"), img: s.photo }))];
    const byRef = Object.fromEntries(items.map((i) => [i.ref, i]));
    p.innerHTML = `<h2 class="sect"><span class="tape">Evidence Board</span> <span class="meta"><span id="cnt"></span></span></h2>
      <p class="meta"><span class="l-long">Tap a file or suspect to pin it, and again to take it down. <b>Tap one pin, then another</b> to run a string between them. Real connections stay and tell you what links them. The rest just go slack.</span><span class="l-short">Tap to pin or unpin. <b>Tap two pins</b> to connect them.</span><span class="kbd-help"> Keyboard: Tab to a pin, Enter to select it, arrow keys to move it (Shift for bigger steps).</span></p>
      <button class="btn small tidy" id="tidy" type="button">Tidy up</button>
      <div class="boardwrap"><aside class="tray" id="tray"><h4>Pin to board</h4>${items.map((i) => `<button class="trayitem${B.pins[i.ref] ? " on" : ""}" data-ref="${esc(i.ref)}" aria-pressed="${B.pins[i.ref] ? "true" : "false"}">${i.img ? `<img src="${esc(i.img)}" alt="" loading="lazy">` : `<span>${i.ico}</span>`}<span class="tl">${esc(i.label)}</span></button>`).join("")}</aside>
      <div class="board" id="board"><svg id="strings" aria-hidden="true"></svg></div></div>
      <div id="found"></div>`;
    const boardEl = $("#board"), svg = $("#strings");
    let sel = null;
    const W = () => boardEl.clientWidth, H = () => boardEl.clientHeight;
    // A pin's spot: x is a share of the width, py is pixels down the wall, so the wall can grow without moving anything.
    const elOf = (ref) => [...boardEl.querySelectorAll(".pin")].find((e) => e.dataset.pin === ref);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const center = (ref) => {
      const pos = B.pins[ref], el = pos && elOf(ref); if (!el || pos.py == null) return;
      const w = el.offsetWidth, h = el.offsetHeight;
      return { x: clamp(pos.x * W(), w / 2 + 8, W() - w / 2 - 8), y: Math.max(h / 2 + 12, pos.py) };
    };
    const linkOf = (x, y) => cur.links.find((l) => (l.a === x && l.b === y) || (l.a === y && l.b === x));
    const keyOf = (l) => l.a + "|" + l.b;
    // a shared wall is three across everywhere, so a phone and a desktop arrange it alike
    const grid = () => { const cols = Math.max(2, Math.floor(W() / (innerWidth <= 620 ? 102 : 168))); return { cols: live ? Math.min(3, cols) : cols, row: rowH() }; };
    // the first place on the wall with no pin near it, reading left to right, top to bottom
    function spot() {
      const g = grid(), cw = W() / g.cols, taken = Object.values(B.pins).filter((q) => q.py != null);
      for (let r = 0; ; r++) for (let k = 0; k < g.cols; k++) {
        const x = (k + 0.5) / g.cols, py = (r + 0.5) * g.row;
        if (!taken.some((q) => Math.abs(q.x - x) * W() < cw * 0.85 && Math.abs(q.py - py) < g.row * 0.85)) return { x, py };
      }
    }
    // the wall is as tall as its lowest pin needs, with room below to drag into
    function size() {
      const need = Math.max(0, ...Object.values(B.pins).map((q) => (q.py == null ? 0 : q.py + grid().row)));
      boardEl.style.minHeight = need ? need + "px" : "";
    }
    function place(ref) { const el = elOf(ref), at = center(ref); if (el && at) { el.style.left = at.x + "px"; el.style.top = at.y + "px"; } }
    function layout() {
      let changed = false;
      const base = H(); // before size() has stretched it: the stylesheet's height
      // pins saved by earlier versions had y as a share of the wall
      for (const q of Object.values(B.pins)) if (q.py == null && q.y != null) { q.py = q.y * base; delete q.y; changed = true; }
      for (const [ref, q] of Object.entries(B.pins)) if (q.py == null) { Object.assign(q, spot()); changed = true; }
      Object.keys(B.pins).forEach(pinEl); size(); Object.keys(B.pins).forEach(place); strings();
      if (changed) st.save();
    }
    // suspects first, then files, in neat rows
    function tidy() {
      const refs = items.map((i) => i.ref).filter((r) => B.pins[r]).sort((a, b) => (b[0] === "s") - (a[0] === "s"));
      if (!refs.length) return flash("Nothing pinned yet.");
      const cols = grid().cols;
      for (let k = 0, top = 10; k < refs.length; k += cols) {
        const row = refs.slice(k, k + cols), tall = Math.max(...row.map((r) => elOf(r).offsetHeight));
        row.forEach((r, n) => { B.pins[r] = { x: (n + 0.5) / cols, py: top + elOf(r).offsetHeight / 2 + 8 }; stampPin(r); });
        top += tall + 26;
      }
      st.save(); layout();
    }
    function curve(a, b, cls) {
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + Math.min(40, Math.hypot(a.x - b.x, a.y - b.y) * 0.12);
      return `<path class="${cls}" d="M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}"/>`;
    }
    function strings(extra = "") {
      svg.setAttribute("viewBox", `0 0 ${W()} ${H()}`);
      svg.innerHTML = B.links.map((k) => { const l = cur.links.find((x) => keyOf(x) === k); if (!l) return ""; const a = center(l.a), b = center(l.b); return a && b ? curve(a, b, "str") : ""; }).join("") + extra;
    }
    function found() {
      const ls = B.links.map((k) => cur.links.find((x) => keyOf(x) === k)).filter(Boolean);
      $("#cnt").textContent = `${ls.length} connection${ls.length === 1 ? "" : "s"} found`;
      $("#found").innerHTML = ls.length ? `<h3 class="sect small">Your findings</h3><ul class="finds">${ls.slice().reverse().map((l) => `<li><span class="pair">${byRef[l.a]?.ico || ""} ${esc(byRef[l.a]?.label || l.a)} <i>↔</i> ${byRef[l.b]?.ico || ""} ${esc(byRef[l.b]?.label || l.b)}</span><span>${esc(l.text)}</span></li>`).join("")}</ul>` : "";
    }
    function pinEl(ref) {
      const it = byRef[ref]; if (!it) return;
      let el = elOf(ref);
      if (!el) {
        el = document.createElement("div"); el.className = "pin " + (ref[0] === "s" ? "sus" : "paper"); el.dataset.pin = ref; el.tabIndex = 0; el.setAttribute("role", "button"); el.setAttribute("aria-pressed", "false"); el.setAttribute("aria-label", it.label + (ref[0] === "s" ? ", suspect" : ", document") + ". Enter to select for a string, arrow keys to move.");
        el.style.setProperty("--tilt", ((ref.length * 7) % 5) - 2 + "deg");
        el.innerHTML = `<span class="push"></span>${it.img ? `<img src="${esc(it.img)}" alt="" draggable="false">` : ""}<span class="pl">${it.img ? "" : it.ico + " "}${esc(it.label)}</span><button class="px" aria-label="Unpin" title="Unpin">×</button>`;
        boardEl.append(el); wire(el, ref);
      }
      const img = $("img", el); if (img && !img.complete) img.onload = () => { place(ref); if ($("#strings")) strings(); }; // its height is known only now
      place(ref);
      return el;
    }
    function wire(el, ref) {
      let drag = null;
      el.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".px")) return;
        el.setPointerCapture(e.pointerId); const at = center(ref); drag = { sx: e.clientX, sy: e.clientY, moved: false, ox: at.x, oy: at.y };
      });
      el.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
        if (!drag.moved && Math.hypot(dx, dy) < 6) return;
        drag.moved = true; el.classList.add("drag"); board.dragging = ref;
        move(ref, drag.ox + dx, drag.oy + dy); sendDrag(ref);
      });
      el.addEventListener("pointerup", () => { if (!drag) return; const moved = drag.moved; drag = null; el.classList.remove("drag"); if (moved) drop(ref); else pressed(ref); });
      // the browser took the touch back (a scroll, a call): keep where the pin got to, and let go
      el.addEventListener("pointercancel", () => { if (drag?.moved) drop(ref); drag = null; el.classList.remove("drag"); });
      el.addEventListener("keydown", (e) => {
        if (e.target !== el) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pressed(ref); return; }
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!d) return;
        e.preventDefault();
        const step = e.shiftKey ? 60 : 18, at = center(ref);
        move(ref, at.x + d[0] * step, at.y + d[1] * step); drop(ref); el.scrollIntoView({ block: "nearest" });
      });
      $(".px", el).onclick = () => unpin(ref);
    }
    // your partner watches the pin travel; where it ends up is saved and synced like any other change
    let sentAt = 0;
    function sendDrag(ref, last) {
      if (!live || !fb || (!last && Date.now() - sentAt < 90)) return;
      sentAt = Date.now(); const [x, v] = spotOf(B.pins[ref]);
      fb.D.update(roomRef(`/players/${fb.uid}`), { drag: { c: c.id, r: ref, x, v, n: sentAt } }).catch(() => {});
    }
    function drop(ref) { board.dragging = null; stampPin(ref); st.save(); sendDrag(ref, true); }
    board.theirs = (m, who) => {
      if (!boardEl.isConnected || m.c !== c.id || !Object.hasOwn(byRef, m.r) || m.r === board.dragging || !(isFinite(m.x) && isFinite(m.v))) return;
      B.pins[m.r] = { x: +m.x, py: m.v * rowH() };
      const el = pinEl(m.r); trayMark(); place(m.r); strings();
      el.dataset.by = who; el.classList.add("theirs"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("theirs"), 900);
    };
    board.refresh = () => {
      if (!boardEl.isConnected) return;
      boardEl.querySelectorAll(".pin").forEach((e) => { if (!B.pins[e.dataset.pin]) e.remove(); });
      layout(); trayMark(); found();
    };
    // x and y in pixels on the wall
    function move(ref, x, y) {
      const el = elOf(ref), hw = el.offsetWidth / 2 + 8, hh = el.offsetHeight / 2 + 12;
      B.pins[ref] = { x: clamp(x, hw, W() - hw) / W(), py: Math.max(hh, y) };
      if (y + hh > H()) boardEl.style.minHeight = y + hh + 60 + "px"; // pulled past the bottom: more wall
      place(ref); strings();
    }
    function unpin(ref) {
      delete B.pins[ref]; if (sel === ref) sel = null;
      elOf(ref)?.remove();
      stampPin(ref); st.save(); trayMark(); layout();
    }
    function trayMark() { p.querySelectorAll(".trayitem").forEach((b) => { const on = !!B.pins[b.dataset.ref]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }); }
    function mark() { boardEl.querySelectorAll(".pin").forEach((e) => { const on = e.dataset.pin === sel; e.classList.toggle("sel", on); e.setAttribute("aria-pressed", String(on)); }); }
    function pressed(ref) {
      if (!sel) { sel = ref; return mark(); }
      if (sel === ref) { sel = null; return mark(); }
      const a = sel; sel = null; mark(); attempt(a, ref);
    }
    function attempt(a, b) {
      const l = linkOf(a, b);
      if (l) {
        const k = keyOf(l);
        if (B.links.includes(k)) return flash("You've already strung those together.");
        B.links.push(k); st.save(); strings(); found();
        flash("Connection found!");
      } else {
        strings(curve(center(a), center(b), "str snap")); flash("The string goes slack. Nothing connects these. Yet.");
        setTimeout(() => { if ($("#strings")) strings(); }, 900);
      }
    }
    $("#tray").onclick = (e) => {
      const b = e.target.closest(".trayitem"); if (!b) return;
      const ref = b.dataset.ref;
      if (B.pins[ref]) return unpin(ref); // tap it again to take it back down
      B.pins[ref] = {}; trayMark(); layout(); stampPin(ref); st.save();
      const el = elOf(ref);
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      el.classList.add("ping"); setTimeout(() => el.classList.remove("ping"), 600);
    };
    Object.keys(B.pins).forEach((r) => { if (!byRef[r]) delete B.pins[r]; });
    $("#tidy").onclick = tidy;
    layout(); found();
    removeEventListener("resize", board.rs); board.rs = () => { if (boardEl.isConnected) layout(); }; addEventListener("resize", board.rs);
  }

  // ---------- objectives ----------
  function objectives(p) {
    const { c, st, payloads } = cur;
    p.innerHTML = `<h2 class="sect"><span class="tape">Objectives</span></h2>${extra("night") && !closedNow() ? `<button type="button" class="callbtn nightbtn" id="night-open"><b>Reconstruct the night</b><span>${st.s.night?.done ? "Done. Look it over" : "Put what happened in order before you accuse"}</span></button>` : ""}<div class="trail">` + c.objectives.map((o, i) => {
      const done = !!st.s.keys[i], open = i === 0 || !!st.s.keys[i - 1];
      if (done) return `<div class="obj done"><span class="num">${icon("check")}</span><span class="solvedstamp" aria-hidden="true">Solved</span><h3>Objective ${i + 1}</h3><p>${esc(o.q)}</p><p class="ok">${esc(payloads[i].msg)}</p></div>`;
      if (!open) {
        const left = c.objectives.length - i;
        return st.s.keys[i - 2] || i === 1 ? `<div class="obj locked rest"><span class="num">${icon("lock")}</span><p>${left === 1 ? "One more objective opens" : `${left} more objectives open, one at a time,`} once you solve this one.</p></div>` : "";
      }
      return `<div class="obj open" data-i="${i}"><span class="num">${i + 1}</span><h3>Objective ${i + 1}</h3><p>${esc(o.q)}</p>
        ${isAccuse(i) ? `<div class="accuse-cta"><button class="btn gold acc-open" type="button">Make your accusation</button>${o.theory ? "" : `<button class="link typeit" type="button">Type a name instead</button>`}</div>` : ""}
        <form ${isAccuse(i) ? "hidden" : ""}><input name="a" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(o.placeholder)}" required><button class="btn">Submit</button></form>
        <p class="msg" aria-live="polite"></p>
        <div class="hints" aria-live="polite">${hintHtml(i)}</div>
        <button class="link hintbtn" type="button" ${hintLevel(i) >= 3 ? "hidden" : ""}>${hintLabel(i)}</button></div>`;
    }).join("") + `</div>`;
    p.querySelectorAll(".obj[data-i]").forEach((box) => {
      const i = +box.dataset.i, msg = $(".msg", box), hb = $(".hintbtn", box);
      hb.onclick = () => {
        st.s.hinted[i] = hintLevel(i) + 1; st.s.hintsUsed[i] = true; st.save();
        $(".hints", box).innerHTML = hintHtml(i); hb.classList.remove("nudge");
        if (hintLevel(i) >= 3) hb.hidden = true; else hb.textContent = hintLabel(i);
      };
      if ((st.s.tries[i] || 0) >= 3 && hintLevel(i) < 3) hb.classList.add("nudge");
      $(".hints", box).onclick = (e) => {
        const b = e.target.closest(".askfile"), d = b && cur.docs.find((x) => x.id === b.dataset.id); if (!d || !partner()) return;
        b.disabled = true; b.textContent = "asked"; liveSend("ask", d, `Asked ${pWho(partner())} to show you "${d.title}"`);
      };
      if ($(".acc-open", box)) {
        $(".acc-open", box).onclick = () => openAccuse(i);
        if ($(".typeit", box)) $(".typeit", box).onclick = (e) => { $("form", box).hidden = false; e.target.hidden = true; $("form input", box).focus(); };
      }
      $("form", box).onsubmit = async (e) => {
        e.preventDefault();
        const typed = String(new FormData(e.target).get("a")), ph = (c.objectives[i].placeholder || "").toLowerCase();
        if (ph.includes("hh:mm") && !/\d{1,2}\s*[:.]?\s*\d{2}/.test(typed)) { msg.className = "msg bad"; msg.textContent = "That doesn't look like a time. Use hh:mm, like 11:30."; return; }
        if (NUMERIC.test(ph) && !/\d/.test(typed)) { msg.className = "msg bad"; msg.textContent = "This answer is a number."; return; }
        const btn = $("button.btn", box); btn.disabled = true; msg.className = "msg"; msg.textContent = "Checking…";
        const got = await tryAnswer(c.objectives[i], typed);
        btn.disabled = false;
        if (!got) {
          const tried = ((st.s.tried ||= {})[i] ||= []), key = norm(typed), seen = tried.includes(key);
          if (!seen) { tried.push(key); if (tried.length > 30) tried.shift(); }
          msg.className = "msg bad"; const tries = seen ? st.s.tries[i] || 1 : (st.s.tries[i] = (st.s.tries[i] || 0) + 1); st.save();
          msg.textContent = answerTip(typed, ph, tries, seen);
          if (tries >= 3 && hintLevel(i) < 3) hb.classList.add("nudge");
          return;
        }
        await solveObjective(i, got.used, got.raw, got.fixed || typed);
      };
    });
  }

  // the shared "objective solved" path, used by the answer form and the accusation
  // answer: the form that unlocked it (shared with a partner); shown: what the player typed, for the red-pen list
  async function solveObjective(i, answer, raw, shown) {
    const { c, st } = cur;
    record("o" + i); st.s.keys[i] = b64e(raw); st.s.answers[i] = norm(answer); st.s.typed[i] = String(shown || answer).trim().slice(0, 40);
    cur.payloads[i] = await readStage(c, i, st.s.keys[i]);
    rebuild(); st.save();
    const closed = i === c.objectives.length - 1, pl = cur.payloads[i];
    const target = `#/${c.id}/${closed ? "briefing" : "evidence"}`;
    if (location.hash === target) route(); else location.hash = target;
    const nq = (pl.talks || []).length;
    flash(closed ? "Case closed!" : `Objective ${i + 1} solved · ${pl.docs.length} new file${pl.docs.length === 1 ? "" : "s"}${nq ? ` · ${nq} new question${nq === 1 ? "" : "s"}` : ""}${pl.call ? " · the phone's ringing" : ""}`);
  }

  // ---------- the accusation: the final "Who…?" (killed, stole, took…) is answered from a lineup ----------
  // Lineup name tag, e.g. "Don Ernesto Valdes" -> "VALDES, E." (titles like Don, Dr. or Mrs. aren't a first name)
// Titles that are never a first name: used for name tags and for typed full names ("Tita Baby Santos" = "Baby Santos").
const TITLE_WORDS = "don|doña|dona|dr|mr|mrs|ms|miss|sir|lady|lord|det|sgt|capt|dep|officer|sheriff|chef|father|sister|mang|aling|tita|tito|lola|lolo|manong|manang|kuya|aunty|auntie|uncle";
const TITLES = new RegExp(`^(${TITLE_WORDS})\\.?$`, "i"), TITLE_LEAD = new RegExp(`(^|\\s)(${TITLE_WORDS})\\.?(?=\\s)`, "gi");
function plateOf(name) {
  const w = name.split(/\s+/), first = w.slice(0, -1).find((x) => !TITLES.test(x));
  return `${w[w.length - 1]}${first ? ", " + first[0] + "." : ""}`.toUpperCase();
}
function isAccuse(i) { const o = cur && cur.c.objectives[i]; return !!o && i === cur.c.objectives.length - 1 && /^who\s/i.test(o.q); }
  // "Who stole the Lady in Blue?" -> "stealing the Lady in Blue"; anything else just names the suspect
  const DEEDS = { killed: "killing", murdered: "murdering", stole: "stealing", took: "taking", robbed: "robbing", burned: "burning", poisoned: "poisoning", kidnapped: "kidnapping", forged: "forging", helped: "helping", opened: "opening", planned: "planning" };
  const deedOf = (q) => { const m = q.match(/^who\s+(\w+)\s+(.+?)\??$/i), v = m && DEEDS[m[1].toLowerCase()]; return v ? `${v} ${m[2]}` : ""; };
  // ---------- friendlier answers ----------
  // A "wrong" answer is often the right one written differently. Before saying "not quite", try the forms that mean
  // exactly the same thing: 9:12 / 09:12 / 9:12 PM / 21:12 · "$1,240.00" / 1240 · "Room 6" / 6 · "the boathouse" /
  // boathouse · "Dr. Lena Ruiz" / Lena Ruiz. Only same-meaning rewrites, never other guesses, so nothing is given away.
  const NUMERIC = /dollar|peso|kilo|number|how many|minutes|age|year/, NAMEY = /full name|surname/;
  const ARTICLE = /^(the|a|an)\s+/i, PLACE = /^(at|in|on|by|inside|behind|under|beneath|near|outside|into|next to)\s+(the\s+|a\s+|an\s+)?/i;
  const FIRM = /[\s,]+(company|co|inc|incorporated|ltd|llc|corp|corporation)\.?$/i;
  const numbersIn = (t) => t.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) || [];
  function answerForms(typed, ph) {
    const t = String(typed).trim(), out = [t];
    const add = (x) => { x = String(x).trim().replace(/[.!?]+$/, ""); if (x && !out.some((y) => norm(y) === norm(x))) out.push(x); };
    add(t);
    if (/hh:mm/.test(ph)) {
      const m = t.match(/(\d{1,2})\s*[:.h]?\s*(\d{2})\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/i);
      if (m && +m[1] <= 23 && +m[2] < 60) {
        const h = +m[1], mm = m[2], ap = m[3] ? (/p/i.test(m[3]) ? "pm" : "am") : null, p2 = (n) => String(n).padStart(2, "0");
        const at = (h24) => {
          const h12 = h24 % 12 || 12, a = h24 < 12 ? "am" : "pm";
          [`${h12}:${mm}`, `${p2(h12)}:${mm}`, `${h12}:${mm} ${a}`, `${p2(h12)}:${mm} ${a}`, `${h24}:${mm}`, `${p2(h24)}:${mm}`].forEach(add);
        };
        if (ap) at(ap === "pm" ? (h % 12) + 12 : h % 12);
        else if (h > 12 || h === 0) at(h);
        else { at((h % 12) + 12); at(h % 12); } // no AM/PM given: both readings of the same clock time
      }
    } else if (NUMERIC.test(ph)) {
      const nums = numbersIn(t);
      if (nums.length === 1) { const n = nums[0]; add(n); add(n.replace(/\.0+$/, "")); add(n.split(".")[0]); add(String(Math.round(+n))); }
    } else if (NAMEY.test(ph)) {
      const bare = t.replace(/'s$/i, "").replace(ARTICLE, "");
      nameVariants(bare).forEach(add);
      add(bare.replace(FIRM, ""));
    } else {
      const a = t.replace(PLACE, ""), b = a.replace(ARTICLE, "");
      [a, b, t.replace(ARTICLE, ""), b.replace(FIRM, "")].forEach(add);
    }
    return out.slice(0, 16);
  }
  async function tryForms(obj, forms) {
    const got = await Promise.all(forms.map((f) => tryUnlock(obj, f).catch(() => null)));
    const k = got.findIndex(Boolean);
    return k < 0 ? null : { raw: got[k], used: forms[k] };
  }
  async function tryAnswer(obj, typed) {
    const ph = (obj.placeholder || "").toLowerCase();
    const hit = await tryForms(obj, answerForms(typed, ph));
    if (hit || /hh:mm/.test(ph) || NUMERIC.test(ph)) return hit;
    // A misspelling isn't a wrong answer: "Robin Hood Bey", "Anne Booth". Try the closest spelling of a name or phrase
    // from files the player has already read (or a suspect's name). Only their own guess, spelt the way the files spell it.
    for (const fix of nearSpellings(typed)) {
      const got = await tryForms(obj, answerForms(fix, ph).slice(0, 6));
      if (got) return { ...got, fixed: fix };
    }
    return null;
  }
  // edit distance with swapped letters counting as one slip, given up early past the limit
  function slips(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let p2 = null, p = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const c = [i]; let low = i;
      for (let j = 1; j <= b.length; j++) {
        let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (p2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        c[j] = v; if (v < low) low = v;
      }
      if (low > max) return max + 1;
      p2 = p; p = c;
    }
    return p[b.length];
  }
  function nearSpellings(typed) {
    const t = String(typed).trim().replace(PLACE, "").replace(ARTICLE, ""), key = norm(t);
    const max = key.length >= 9 ? 2 : key.length >= 5 ? 1 : 0;
    if (!max) return [];
    const { c, st } = cur, texts = [...c.suspects.map((x) => x.name), c.call ? c.call.who : ""];
    cur.docs.forEach((d) => { if (held(d) && st.s.read[d.id]) texts.push(d.title, docText(d)); });
    const n = t.split(/\s+/).length, best = new Map();
    for (const text of texts) {
      const w = text.split(/\s+/).map((x) => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
      for (let k = Math.max(1, n - 1); k <= n + 1; k++) for (let i = 0; i + k <= w.length; i++) {
        const phrase = w.slice(i, i + k).join(" "), pk = norm(phrase);
        if (!pk || pk === key || best.has(pk)) continue;
        const d = slips(key, pk, max);
        if (d <= max) best.set(pk, [d, phrase]);
      }
    }
    return [...best.values()].sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, phrase]) => phrase);
  }
  // a gentle word when it really is wrong
  function answerTip(typed, ph, tries, seen) {
    if (seen) return "You've tried that one already. Something else in the files?";
    if (/full name/.test(ph) && !/\s/.test(typed.trim())) return "Not quite. If you have the right person, try their full name.";
    if (NUMERIC.test(ph) && numbersIn(typed).length > 1) return "Give just one number.";
    return tries >= 3 ? `Not quite (attempt ${tries}). Stuck? A hint is right below.` : "Not quite. Go back through the files.";
  }

  function nameVariants(n) {
    const bare = n.replace(TITLE_LEAD, " ").replace(/\s+/g, " ").trim(), w = bare.split(/\s+/);
    return [...new Set([n, bare, w.length > 1 ? `${w[0]} ${w[w.length - 1]}` : bare, w[w.length - 1]])];
  }
  // both signatures in? reveal them, once
  function checkSigns() {
    const el = $("#accuse"), p = partner(), mine = live?.mine, theirs = p?.sign;
    if (el && !p) el._alone?.();
    if (!el || !mine || !theirs || theirs.c !== mine.c) return;
    live.used ||= new Set();
    if (live.used.has(theirs.n) || live.used.has(mine.n)) return;
    live.used.add(theirs.n); live.used.add(mine.n);
    el._reveal(mine, theirs, p);
  }
  function closeAccuse() {
    const el = $("#accuse"); if (!el) return;
    if (live?.mine) { live.mine = null; fb?.D.update(roomRef(`/players/${fb.uid}`), { sign: null }).catch(() => {}); } // withdraw
    el._off?.(); el.remove(); document.body.classList.remove("noscroll"); shareScreen();
    for (const sel of ["#app", ".audio"]) { const x = $(sel); if (x) x.inert = false; }
    $(".acc-open")?.focus();
  }
  // the theory board: a file each for motive, means and opportunity. It's one board for the pair: [fileId, time]
  const SLOTS = [["motive", "Motive", "Why they did it"], ["means", "Means", "The weapon, or the trace it left"], ["opportunity", "Opportunity", "What shows they could have done it"]];
  const slotOf = (k) => cur.st.s.theory?.[k]?.[0] || "";
  const boardNow = () => SLOTS.map(([k]) => slotOf(k)).join(",");
  const theoryOut = () => Object.entries(cur.st.s.theory || {}).map(([k, [id, t]]) => [k, id, t]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  function theoryIn(list) {
    let n = 0;
    for (const [k, id, t] of list || []) {
      if (!SLOTS.some(([s]) => s === k) || !(id === "" || isDocId(id)) || !Number.isFinite(t) || cur.st.s.theory?.[k]?.[1] >= t) continue;
      (cur.st.s.theory ||= {})[k] = [id, t]; n++;
    }
    return n;
  }

  // ---------- the phone call, the night to put in order, and how it happened ----------
  // All three come out of the unlocked stages (cur.payloads), so nothing here is readable before it's earned.
  const extra = (k) => cur.payloads.find((p) => p && p[k])?.[k];
  const closedNow = () => solvedCount(cur.c) === cur.c.objectives.length;

  // a full-screen sheet, like the accusation: one at a time
  function sheet(label, html) {
    closeSheet();
    const el = document.createElement("div");
    el.className = "accuse extra"; el.id = "extra";
    el.innerHTML = `<div class="acc-box" role="dialog" aria-modal="true" aria-label="${esc(label)}"><button class="acc-x" type="button" aria-label="Close">${icon("x")}</button><div class="x-body">${html}</div></div>`;
    document.body.append(el); document.body.classList.add("noscroll");
    for (const s of ["#app", ".audio"]) { const x = $(s); if (x) x.inert = true; }
    const onKey = (e) => { if (e.key === "Escape") closeSheet(); };
    document.addEventListener("keydown", onKey);
    el._off = () => document.removeEventListener("keydown", onKey);
    $(".acc-x", el).onclick = closeSheet; $(".acc-x", el).focus();
    return el;
  }
  function closeSheet() {
    const el = $("#extra"); if (!el) return;
    el._off(); el.remove(); document.body.classList.remove("noscroll");
    for (const s of ["#app", ".audio"]) { const x = $(s); if (x) x.inert = false; }
  }

  // --- the call: each detective gets one question (solo gets two); whatever isn't asked is never heard
  const mySlot = () => {
    const asked = cur.st.s.call || {};
    return (role() === "solo" ? ["S1", "S2"] : [role()]).find((k) => !asked[k]);
  };
  const callOut = () => Object.entries(cur.st.s.call || {}).map(([k, [id, t]]) => [k, id, t]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  function callIn(list) {
    let n = 0;
    for (const [k, id, t] of list || []) {
      if (!["A", "B", "S1", "S2"].includes(k) || !/^[\w-]{1,30}$/.test(id) || !Number.isFinite(t) || cur.st.s.call?.[k]) continue;
      (cur.st.s.call ||= {})[k] = [id, t]; n++;
    }
    return n;
  }
  function callbar() {
    const bar = $("#callbar"); if (!bar) return;
    const call = extra("call");
    if (!call || closedNow()) { bar.innerHTML = ""; return; }
    const fresh = !Object.keys(cur.st.s.call || {}).length;
    bar.innerHTML = `<button type="button" class="callbtn${fresh ? " ringing" : ""}" id="call-open"><b>${fresh ? "Incoming call" : "The phone call"}</b><span>${esc(call.who)}${mySlot() ? " · your question is waiting" : " · read it again"}</span></button>`;
  }
  function openCall() {
    const call = extra("call"); if (!call || $("#accuse")) return;
    const el = sheet(`Phone call from ${call.who}`, "");
    el._call = () => {
      const asked = Object.entries(cur.st.s.call || {}).sort((a, b) => a[1][1] - b[1][1]), slot = mySlot(), taken = new Set(asked.map(([, [id]]) => id));
      const sur = esc(call.who.split(/\s+/).pop().toUpperCase());
      $(".x-body", el).innerHTML = `${call.photo ? `<img class="caller" src="${esc(call.photo)}" alt="">` : ""}<p class="acc-kick">On the line</p><h2>${esc(call.who)}</h2><p class="acc-q">${esc(call.role)}</p>
        <div class="call-lines"><p><b>${sur}:</b> ${esc(call.open)}</p>${asked.map(([k, [id]]) => { const q = call.questions.find((x) => x.id === id); return q ? `<p class="me"><b>${k[0] === "S" ? "DET" : `DET ${k}`}:</b> ${esc(q.q)}</p><p><b>${sur}:</b> ${esc(q.a)}</p>` : ""; }).join("")}</div>
        ${slot ? `<p class="call-note">${role() === "solo" ? "The line is bad. You can ask two questions in all." : "The line is bad. You get one question, your partner gets one. Agree who asks what."}</p>
          <div class="qs">${call.questions.filter((q) => !taken.has(q.id)).map((q) => `<button type="button" class="qbtn" data-q="${q.id}">${esc(q.q)}</button>`).join("")}</div>`
        : `<p class="call-note">${role() === "solo" ? "The line is dead." : "You've asked yours."}</p>`}`;
      $(".x-body", el).querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => {
        const k = mySlot(); if (!k) return;
        (cur.st.s.call ||= {})[k] = [b.dataset.q, Date.now()]; cur.st.save(); el._call(); callbar();
      }));
    };
    el._call();
  }

  // --- the crime lab: two requests for the pair, and a report a couple of minutes later
  const LAB_N = 2, labMs = () => (window.TEST_DB ? 1500 : 120e3);
  const labLeft = () => LAB_N - Object.keys(cur.st.s.lab || {}).length;
  const labReady = (id) => { const r = cur.st.s.lab?.[id]; return r && Date.now() - r[0] >= labMs(); };
  const labOut = () => Object.entries(cur.st.s.lab || {}).map(([id, [t, who]]) => [id, t, who]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  function labIn(list) {
    let n = 0;
    for (const [id, t, who] of list || []) {
      if (!/^[\w-]{1,30}$/.test(id) || !Number.isFinite(t) || cur.st.s.lab?.[id]) continue;
      (cur.st.s.lab ||= {})[id] = [t, who === "A" || who === "B" ? who : ""]; n++;
    }
    return n;
  }
  const labBtn = () => cur.lab?.length ? `<button type="button" class="callbtn labbtn" id="lab-open"><b>Crime lab</b><span>${labLeft() > 0 ? `${plural(labLeft(), "request")} left. Agree on what's worth testing.` : "No requests left. Read your reports."}</span></button>` : "";
  function openLab() {
    if (!cur.lab?.length) return;
    const el = sheet("Crime lab", ""); let sure = "";
    el._lab = () => {
      const left = labLeft();
      $(".x-body", el).innerHTML = `<p class="acc-kick">State crime laboratory</p><h2>Send it to the lab</h2><p class="acc-q">${left > 0 ? `You have ${plural(left, "request")} left for this case, between the two of you. A report takes about two minutes.` : "Both requests are used."}</p>
        <ul class="lab">${cur.lab.map((t) => {
          const r = cur.st.s.lab?.[t.id], who = r?.[1] ? `Det. ${r[1]}` : "You";
          const status = !r ? (left > 0 ? `<button type="button" class="btn small${sure === t.id ? " gold" : ""}" data-lab="${t.id}">${sure === t.id ? `Send it: uses 1 of ${left}` : "Send to the lab"}</button>` : "")
            : labReady(t.id) ? `<div class="lab-report"><b>Report</b> ${esc(t.result)}</div>`
            : `<p class="lab-wait">In the lab, sent by ${who}. Ready in ${Math.max(1, Math.ceil((labMs() - (Date.now() - r[0])) / 1000))}s</p>`;
          return `<li class="${r ? "sent" : ""}"><span class="lab-ex">${esc(t.doc)}</span><b>${esc(t.test)}</b>${status}</li>`;
        }).join("")}</ul>`;
      $(".x-body", el).querySelectorAll("[data-lab]").forEach((b) => (b.onclick = () => {
        if (sure !== b.dataset.lab) { sure = b.dataset.lab; return el._lab(); }
        if (labLeft() <= 0) return;
        (cur.st.s.lab ||= {})[sure] = [Date.now(), role() === "solo" ? "" : role()]; sure = ""; cur.st.save(); el._lab();
      }));
    };
    el._lab();
    clearInterval(el._tick); el._tick = setInterval(() => (el.isConnected ? el._lab() : clearInterval(el._tick)), 1000);
  }
  // reports that come in while you're busy elsewhere
  setInterval(() => {
    if (!cur?.lab?.length) return;
    for (const t of cur.lab) if (labReady(t.id) && !cur.st.s.labSeen?.[t.id]) {
      (cur.st.s.labSeen ||= {})[t.id] = 1; cur.st.save(); flash(`Lab report in: ${t.test}`);
    }
  }, 3000);

  // --- the night: put what happened in order. The list starts shuffled the same way on both phones.
  function nightState() {
    const night = extra("night");
    let s = cur.st.s.night;
    if (!s || s.o.length !== night.length) {
      const mix = (i) => [...`${cur.c.id}:${i}`].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 100003, 7);
      let o = night.map((_, i) => i).sort((a, b) => mix(a) - mix(b));
      if (o.every((v, i) => v === i)) o = o.reverse();
      s = { o, t: 0, done: false };
    }
    return s;
  }
  const nightOut = () => (cur.st.s.night ? [cur.st.s.night.o, cur.st.s.night.t, cur.st.s.night.done ? 1 : 0] : 0);
  function nightIn(v) {
    if (!Array.isArray(v)) return 0;
    const [o, t, done] = v, have = cur.st.s.night;
    if (!Array.isArray(o) || o.length > 20 || ![...o].sort((a, b) => a - b).every((x, i) => x === i) || !Number.isFinite(t) || (have && (have.done || (!done && have.t >= t)))) return 0;
    cur.st.s.night = { o, t, done: !!done };
    return 1;
  }
  // the times you noted in the notebook, to work from
  function mineTl() {
    const L = [...(cur.st.s.timeline || [])].sort((a, b) => tlKey(a) - tlKey(b));
    return L.length ? `<details class="mytl"><summary>Your notebook timeline (${L.length})</summary><ol>${L.map((e) => `<li><time>${tlFmt(e)} ${e.ap}</time> ${esc(e.what)}</li>`).join("")}</ol></details>`
      : `<p class="mytl-none">Tip: select a time in any file and tap <b>Timeline</b> to collect times in your notebook.</p>`;
  }
  function openNight() {
    const night = extra("night"); if (!night) return;
    const el = sheet("Reconstruct the night", "");
    el._night = (note = "") => {
      const s = nightState();
      $(".x-body", el).innerHTML = `<p class="acc-kick">Put it in order</p><h2>Reconstruct the night</h2><p class="acc-q">${s.done ? "That's how it went." : "Earliest at the top. The times are in your files."}</p>
        <ol class="night${s.done ? " done" : ""}">${s.o.map((v, i) => `<li>${s.done ? `<time>${esc(night[v].t)}</time>` : ""}<span>${esc(night[v].text)}</span>${s.done ? "" : `<span class="mv"><button type="button" data-m="${i}" data-d="-1" aria-label="Earlier"${i ? "" : " disabled"}>↑</button><button type="button" data-m="${i}" data-d="1" aria-label="Later"${i < s.o.length - 1 ? "" : " disabled"}>↓</button></span>`}</li>`).join("")}</ol>
        <p class="acc-msg" aria-live="polite">${esc(note)}</p>${s.done ? "" : `<button type="button" class="btn gold" id="night-check">Check the order</button>`}${mineTl()}`;
      $(".x-body", el).querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => {
        const i = +b.dataset.m, j = i + +b.dataset.d, o = [...s.o];
        [o[i], o[j]] = [o[j], o[i]];
        cur.st.s.night = { o, t: Date.now(), done: false }; cur.st.save(); el._night();
        $(`[data-m="${j}"][data-d="${b.dataset.d}"]:not(:disabled)`, el)?.focus();
      }));
      const check = $("#night-check", el);
      if (check) check.onclick = () => {
        const right = s.o.filter((v, i) => v === i).length, done = right === s.o.length;
        cur.st.s.night = { o: s.o, t: Date.now(), done }; cur.st.save();
        el._night(done ? "Every one in place." : `${right} of ${s.o.length} are in the right place.`);
        if (done) navigator.vibrate?.(120);
      };
    };
    el._night();
  }

  // --- how it happened: step by step, and whether you put each clue to use
  function usedClue(title) {
    const s = cur.st.s, ref = "d:" + title, id = cur.docs.find((d) => d.title === title)?.id;
    return s.board.links.some((k) => k.split("|").includes(ref)) || !!s.board.pins[ref] || Object.values(s.theory || {}).some(([d]) => d === id)
      || Object.values(s.talk).some((T) => T.log.some((m) => m.t === "p" && m.text === title));
  }
  function openScene() {
    const scene = extra("scene"); if (!scene) return;
    const el = sheet("How it happened", "");
    let n = 1;
    const draw = () => {
      const end = n >= scene.length, used = scene.filter((x) => usedClue(x.clue)).length;
      $(".x-body", el).innerHTML = `<p class="acc-kick">The case, replayed</p><h2>How it happened</h2>
        <ol class="scene">${scene.slice(0, n).map((x) => { const got = usedClue(x.clue); return `<li><time>${esc(x.t)}</time><p>${esc(x.text)}</p><span class="clue ${got ? "got" : "missed"}">${got ? "You used" : "Slipped past you"}: ${esc(x.clue)}</span></li>`; }).join("")}</ol>
        ${end ? `<p class="acc-msg ok">You put ${used} of ${scene.length} of these to use.</p>` : `<button type="button" class="btn gold" id="scene-next">Next</button>`}`;
      const next = $("#scene-next", el);
      if (next) { next.onclick = () => { n++; draw(); }; next.focus(); next.scrollIntoView({ block: "nearest" }); }
      else $(".scene li:last-child", el).scrollIntoView({ block: "nearest" });
    };
    draw();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("#call-open, #night-open, #see-how, #lab-open"); if (!b || !cur) return;
    if (b.id === "lab-open") return openLab();
    if (b.id === "night-open") return openNight();
    if (b.id === "see-how") return openScene();
    openCall(); liveSay(0, { q: "~call" }); // your partner is pulled into the call too
  });
  addEventListener("hashchange", () => closeSheet());

  // the files for the theory board: the ones pinned on your wall first
  function fileOpts() {
    const opt = (d) => `<option value="${d.id}">${esc(d.title)}${held(d) ? "" : ` (Detective ${d.owner} holds it)`}</option>`;
    const pinned = cur.docs.filter((d) => cur.st.s.board.pins["d:" + d.title]);
    return pinned.length ? `<optgroup label="On your board">${pinned.map(opt).join("")}</optgroup><optgroup label="All files">${cur.docs.filter((d) => !pinned.includes(d)).map(opt).join("")}</optgroup>` : cur.docs.map(opt).join("");
  }
  function openAccuse(i) {
    const { c, st } = cur;
    closeAccuse();
    const deed = deedOf(c.objectives[i].q);
    const theory = c.objectives[i].theory;
    // with your partner on this case, the warrant takes two signatures
    const mate = partner(), together = !!(mate && mate.c === c.id);
    const el = document.createElement("div");
    el.className = "accuse"; el.id = "accuse";
    el.innerHTML = `<div class="acc-box" role="dialog" aria-modal="true" aria-labelledby="acc-h">
      <button class="acc-x" type="button" aria-label="Close">${icon("x")}</button>
      <p class="acc-kick">Objective ${i + 1} of ${c.objectives.length} · The final one</p>
      <h2 id="acc-h">Make your accusation</h2>
      <p class="acc-q">${esc(c.objectives[i].q)} ${theory ? "Pick the suspect, then build your theory with a file for each part. Two parts must hold up, and all three make it airtight." : "Pick the suspect the evidence points to."} If the case doesn't hold, you can always try again.</p>
      <div class="acc-line">${c.suspects.map((s, k) => {
        const plate = plateOf(s.name);
        return `<button type="button" class="acc-sus${st.s.cleared[k] ? " out" : ""}" data-k="${k}" aria-pressed="false">
          <span class="mug" aria-hidden="true">${s.photo ? `<img src="${esc(s.photo)}" alt="" loading="lazy">` : ""}<span class="placard">${esc(plate)}</span></span>
          <b>${esc(s.name)}</b><small>${esc(s.role)}${st.s.cleared[k] ? " · ruled out" : ""}</small></button>`;
      }).join("")}</div>
      ${theory ? `<div class="theory">${SLOTS.map(([k, name, what]) => `<label class="acc-proof"><span>${name}<small>${what}</small></span><select data-slot="${k}"><option value="">Choose a file…</option>${fileOpts()}</select></label>`).join("")}</div>` : ""}
      <div class="warrant" aria-live="polite"></div>
      <div class="acc-bar"><p class="acc-msg" aria-live="polite">Choose a suspect.</p><button class="btn gold acc-go" type="button" disabled>${together ? "Sign the warrant" : "Accuse"}</button></div>
      ${together ? `<p class="acc-two">Two signatures needed. You each choose without seeing the other's, then both are revealed.</p>` : ""}</div>`;
    document.body.append(el); document.body.classList.add("noscroll"); shareScreen();
    for (const sel of ["#app", ".audio"]) { const x = $(sel); if (x) x.inert = true; }
    const msg = $(".acc-msg", el), go = $(".acc-go", el), slots = [...el.querySelectorAll(".theory select")];
    const filled = () => slots.every((x) => x.value);
    const ready = () => { go.disabled = pick < 0 || !filled(); };
    let pick = -1, busyA = false;
    const choose = (k) => {
      if (busyA) return;
      pick = k;
      el.querySelectorAll(".acc-sus").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.k === k)));
      msg.textContent = deed ? `Accuse ${c.suspects[k].name} of ${deed}?` : `Accuse ${c.suspects[k].name}?`; msg.className = "acc-msg";
      ready();
    };
    // show the board as it stands; a change under a pending signature withdraws it
    el._theory = () => {
      slots.forEach((x) => (x.value = slotOf(x.dataset.slot)));
      if (el.classList.contains("waiting") && live?.mine && live.mine.d !== boardNow()) {
        live.mine = null; el.classList.remove("waiting"); busyA = false; fb?.D.update(roomRef(`/players/${fb.uid}`), { sign: null }).catch(() => {});
        msg.className = "acc-msg bad"; msg.textContent = "The theory board changed. Look it over, then sign again.";
      }
      if (!busyA) ready();
    };
    slots.forEach((x) => (x.onchange = () => { (st.s.theory ||= {})[x.dataset.slot] = [x.value, Date.now()]; st.save(); el._theory(); }));
    el.querySelectorAll(".acc-sus").forEach((b) => (b.onclick = () => choose(+b.dataset.k)));
    const leavable = () => !busyA || el.classList.contains("waiting"); // waiting for a signature can always be called off
    $(".acc-x", el).onclick = () => { if (leavable()) closeAccuse(); };
    const onKey = (e) => { if (e.key === "Escape" && leavable()) closeAccuse(); };
    document.addEventListener("keydown", onKey); el._off = () => document.removeEventListener("keydown", onKey);
    const sheet = $(".warrant", el);
    const decide = async (pick, board, stamp) => {
      busyA = true; go.disabled = true; el.classList.add("deciding");
      const S = c.suspects[pick], card = el.querySelector(`.acc-sus[data-k="${pick}"]`);
      msg.className = "acc-msg"; msg.textContent = "The file goes to the district attorney…";
      const wait = new Promise((r) => setTimeout(r, 1400));
      let raw = null, used = S.name;
      for (const v of nameVariants(S.name)) { raw = await tryUnlock(c.objectives[i], v); if (raw) { used = v; break; } }
      await wait;
      el.classList.remove("deciding");
      // how many of the three parts hold
      let holds = 0;
      if (theory) for (const [n, id] of board.split(",").entries()) { const doc = cur.docs.find((d) => d.id === id); if (doc && theory[SLOTS[n][0]].includes(await sha(doc.title))) holds++; }
      const proven = !theory || holds >= 2;
      if (!raw || !proven) {
        const tries = (st.s.tries[i] = (st.s.tries[i] || 0) + 1);
        if (!(st.s.accused ||= []).includes(stamp)) st.s.accused.push(stamp); // one wrong warrant counts once for the pair
        st.save();
        // with a theory in play, don't say which half was wrong
        if (!theory) card.classList.add("wrong");
        card.setAttribute("aria-pressed", "false");
        msg.className = "acc-msg bad"; msg.textContent = `${theory ? "That case won't hold up in court." : `The case against ${S.name} falls apart.`} ${tries >= 3 ? "Take a hint from the Goals page, or look again." : "Go back over the files, or try again."}`;
        busyA = false; choose.reset(); return;
      }
      card.classList.add("right"); msg.className = "acc-msg ok"; msg.textContent = `${S.name}. The evidence holds.`;
      if (theory) {
        st.s.verdict = holds; st.save();
        msg.textContent += holds === 3 ? " An airtight case." : " Convicted, but narrowly: the defence picked one part of your theory apart.";
      }
      await new Promise((r) => setTimeout(r, 1700));
      closeAccuse();
      await solveObjective(i, used, raw);
    };
    choose.reset = () => { pick = -1; go.disabled = true; };
    // both picks, side by side, once both are in
    el._reveal = (mine, theirs, p) => {
      const line = (who, g) => `<p><b>${esc(who)}</b> ${esc(c.suspects[g.k]?.name || "?")}</p>`;
      const agreed = mine.k === theirs.k && mine.d === theirs.d;
      sheet.innerHTML = `${line("You", mine)}${line(pWho(p), theirs)}<span class="w-stamp ${agreed ? "yes" : "no"}">${agreed ? "Signed" : "Not agreed"}</span>`;
      sheet.scrollIntoView({ block: "nearest" }); navigator.vibrate?.(120);
      el.classList.remove("waiting"); busyA = false;
      sheet.classList.toggle("boards", mine.d !== theirs.d);
      if (agreed) return decide(mine.k, mine.d, Math.max(mine.n, theirs.n));
      msg.className = "acc-msg bad"; msg.textContent = mine.k !== theirs.k ? "You don't agree. Talk it over, then sign again." : "Your theory boards didn't match yet. Check the board, then sign again."; ready();
    };
    el._alone = () => {
      if (!el.classList.contains("waiting")) return;
      el.classList.remove("waiting"); busyA = false; live && (live.mine = null); ready();
      msg.className = "acc-msg bad"; msg.textContent = "Your partner left the room. Sign again when they're back, or accuse on your own.";
      go.textContent = "Accuse";
    };
    go.onclick = () => {
      if (pick < 0 || busyA || !filled()) return;
      if (!together || !live || !partner()) return decide(pick, boardNow(), Date.now());
      const mine = { c: c.id, k: pick, d: theory ? boardNow() : "", n: Date.now() };
      live.mine = mine; busyA = true; go.disabled = true; el.classList.add("waiting"); sheet.innerHTML = "";
      msg.className = "acc-msg"; msg.textContent = `Signed. Waiting for ${pWho(partner())} to sign…`;
      fb.D.update(roomRef(`/players/${fb.uid}`), { sign: mine }).catch(() => {});
      checkSigns();
    };
    el._theory();
    requestAnimationFrame(() => (el.querySelector(".acc-sus:not(.out)") || el.querySelector(".acc-sus")).focus());
  }

  function flash(t) {
    document.querySelectorAll(".toast").forEach((e) => e.remove());
    const el = document.createElement("div"); el.className = "toast"; el.setAttribute("role", "status"); el.textContent = t; document.body.append(el);
    setTimeout(() => el.remove(), 3200);
  }

  // ---------- shared wall + sticky notes ----------
  // The wall: x is a share of its width, v counts rows down, so a phone and a desktop mean the same spot.
  // Whoever touched a pin (or a note) last wins, so every change carries its time.
  const rowH = () => (innerWidth <= 620 ? 136 : 190) * textScale();
  // Whatever arrives from the other phone is checked before it's used as a name for something: anyone with a room
  // code or a progress link can send one, and a name like "__proto__" would reach into the browser's own objects.
  const isDocId = (id) => /^\d+-\d+$/.test(id);
  const isRef = (r) => typeof r === "string" && (r.startsWith("d:") || r.startsWith("s:"));
  const isSuspect = (si) => /^\d+$/.test(si) && +si < cur.c.suspects.length;
  const stampPin = (ref) => { const B = cur.st.s.board; if (B.pins[ref]) { (B.t ||= {})[ref] = Date.now(); delete B.gone?.[ref]; } else (B.gone ||= {})[ref] = Date.now(); };
  const spotOf = (p) => (p.py == null ? [] : [+p.x.toFixed(3), +(p.py / rowH()).toFixed(2)]);
  function wallOut() {
    const B = cur.st.s.board, w = Object.entries(B.pins).map(([r, p]) => [r, B.t?.[r] || 0, 1, ...spotOf(p)]);
    Object.entries(B.gone || {}).forEach(([r, t]) => { if (!B.pins[r]) w.push([r, t, 0]); });
    return w.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }
  function wallIn(list) {
    const B = cur.st.s.board; let n = 0;
    for (const [r, t, on, x, v] of list || []) {
      if (!isRef(r) || (on && x != null && !(isFinite(x) && isFinite(v)))) continue;
      const mine = Math.max(B.t?.[r] || 0, B.gone?.[r] || 0), have = B.pins[r];
      if (t < mine || r === board.dragging) continue;
      if (!on) { if (have && t > mine) { delete B.pins[r]; (B.gone ||= {})[r] = t; n++; } continue; }
      const theirs = x == null ? [] : [x, v], ours = have ? spotOf(have) : null;
      // a tie (two walls that never met) is settled the same way on both phones
      if (have && (!theirs.length || String(theirs) === String(ours) || (t === mine && String(theirs) < String(ours)))) continue;
      B.pins[r] = theirs.length ? { x, py: v * rowH() } : {};
      (B.t ||= {})[r] = t; delete B.gone?.[r]; n++;
    }
    return n;
  }
  const me = () => (role() === "solo" ? "S" : role());
  const notesOn = (id) => Object.entries(cur.st.s.stickies?.[id] || {}).filter(([, [, text]]) => text);
  const notesOut = () => Object.entries(cur.st.s.stickies || {}).flatMap(([id, by]) => Object.entries(by).map(([who, [t, text]]) => [id, who, t, text])).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
  function notesIn(list) {
    const got = [];
    for (const [id, who, t, text] of list || []) {
      if (!/^[ABS]$/.test(who) || !isDocId(id)) continue;
      const by = ((cur.st.s.stickies ||= {})[id] ||= {});
      if (by[who] && by[who][0] >= t) continue;
      by[who] = [t, String(text).slice(0, 120)];
      got.push(text ? id : "-" + id); // "-" marks a note taken off
    }
    return got;
  }
  // the notes on an open file: your partner's to read, yours to write
  let draft = null; // { id, text } typed but not stuck yet
  function stickIt() {
    if (!draft || !cur) return;
    const { id, text } = draft, who = me(), old = cur.st.s.stickies?.[id]?.[who]?.[1] || "";
    draft = null;
    if (text.trim() === old) return;
    ((cur.st.s.stickies ||= {})[id] ||= {})[who] = [Date.now(), text.trim().slice(0, 120)];
    cur.st.save();
  }
  const theirStickies = (d) => notesOn(d.id).filter(([who]) => who !== me()).map(([who, [, text]]) => `<div class="sticky theirs"><b>${who === "S" ? "A note" : `Detective ${who}’s note`}</b>${esc(text)}</div>`).join("");
  function stickyHtml(d) {
    const own = cur.st.s.stickies?.[d.id]?.[me()]?.[1] || "";
    return theirStickies(d)
      + (own ? `<label class="sticky mine"><b>Your note</b><textarea maxlength="120" rows="2">${esc(own)}</textarea></label>`
        : `<button type="button" class="sticky-add">${icon("clip")} Stick a note on this file</button>`);
  }
  function drawStickies(d) {
    const box = $("#stickies"); if (!box) return;
    const typing = $("textarea", box);
    if (typing && typing === document.activeElement && box.dataset.doc === d.id) {
      box.querySelectorAll(".sticky.theirs").forEach((e) => e.remove());
      box.insertAdjacentHTML("afterbegin", theirStickies(d));
      return;
    }
    box.dataset.doc = d.id;
    box.innerHTML = stickyHtml(d);
    let pause = 0;
    const wire = (ta) => { ta.oninput = () => { draft = { id: d.id, text: ta.value }; clearTimeout(pause); pause = setTimeout(stickIt, 500); }; ta.onblur = stickIt; };
    const ta = $("textarea", box); if (ta) wire(ta);
    const add = $(".sticky-add", box);
    if (add) add.onclick = () => {
      add.outerHTML = `<label class="sticky mine"><b>Your note</b><textarea maxlength="120" rows="2" placeholder="Check the time on this…"></textarea></label>`;
      const t = $("textarea", box); wire(t); t.focus();
    };
  }

  // ---------- share progress ----------
  const linkKey = (l) => l.a + "|" + l.b;
  const toB64u = (t) => btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const fromB64u = (t) => atob(t.replace(/-/g, "+").replace(/_/g, "/"));
  function makeCode() {
    const { c, st } = cur;
    const o = c.objectives.map((_, i) => (st.s.keys[i] ? (st.s.answers[i] ? "a:" + st.s.answers[i] : "k:" + st.s.keys[i]) : null));
    const x = [], q = [], m = [];
    const tn = Object.entries(st.s.talk).flatMap(([si, T]) => Object.entries(T.tones || {}).map(([who, tone]) => [+si, who, tone])).sort();
    Object.entries(st.s.talk).forEach(([si, T]) => { Object.keys(T.asked).forEach((id) => q.push(si + ":" + id)); Object.keys(T.cracked).forEach((id) => x.push(si + ":" + id)); Object.entries(T.miss || {}).forEach(([doc, k]) => m.push([+si, doc, k])); });
    const l = st.s.board.links.map((k) => cur.links.findIndex((q) => linkKey(q) === k)).filter((i) => i >= 0);
    const r = Object.keys(st.s.cleared).filter((i) => st.s.cleared[i]);
    const t = Object.fromEntries(Object.entries(st.s.typed || {}).filter(([i]) => st.s.keys[i]));
    const h = c.objectives.map((_, i) => hintCount(i)), a = [...(st.s.accused || [])].sort();
    const json = JSON.stringify({ v: 1, c: c.id, o, q, m, x, l, r, t, h, a, e: eventsOut(), th: theoryOut(), tn, cl: callOut(), lb: labOut(), qq: quotesOut(), ng: nightOut(), vd: st.s.verdict || 0, w: wallOut(), n: notesOut() }).replace(/[\u0080-\uffff]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
    return "DD1." + toB64u(json);
  }
  function parseCode(raw) {
    let t = (raw || "").trim();
    const m = t.match(/DD1\.[A-Za-z0-9_-]+/); if (!m) throw new Error("That doesn't look like a progress code (it should start with DD1.).");
    let d; try { d = JSON.parse(fromB64u(m[0].slice(4))); } catch { throw new Error("That code is damaged. Try copying it again."); }
    if (d.v !== 1) throw new Error("This code is from a different version of the game.");
    if (d.c !== cur.c.id) throw new Error("That code is for a different case.");
    return d;
  }
  async function mergeCode(raw) {
    const d = parseCode(raw), { c, st } = cur, got = { o: 0, q: 0, x: 0, l: 0, w: 0, th: 0, cl: 0, ng: 0, lb: 0, n: [] };
    for (let i = 0; i < c.objectives.length; i++) {
      const v = d.o[i]; if (!v) break;
      if (st.s.keys[i]) continue;
      let key = null;
      try {
        if (v.startsWith("a:")) { const r = await tryUnlock(c.objectives[i], v.slice(2)); if (r) { key = b64e(r); st.s.answers[i] = v.slice(2); } }
        else if (v.startsWith("k:")) { await readStage(c, i, v.slice(2)); key = v.slice(2); }
      } catch { /* bad entry */ }
      if (!key) break;
      st.s.keys[i] = key; if (d.t?.[i]) st.s.typed[i] = String(d.t[i]).slice(0, 40);
      cur.payloads[i] = await readStage(c, i, key); rebuild(); got.o++;
    }
    const itemOf = (e) => { const [si, id] = String(e).split(":"); return [si, id, isSuspect(si) ? cur.talks[si].find((q) => q.id === id) : undefined]; };
    for (const e of d.q || []) { const [si, , it] = itemOf(e); if (it && hear(si, it)) got.q++; }
    for (const [si, doc, k] of d.m || []) if (hearMiss(si, doc, k)) got.q++;
    for (const [si, who, tone] of d.tn || []) if (typeof who === "string" && hearTone(si, tone, who, who[0] === "S" ? undefined : who[0])) got.q++;
    for (const e of d.x || []) {
      const [si, , it] = itemOf(e);
      if (it && hearCrack(si, it)) got.x++;
    }
    for (const [to, k] of d.qq || []) if (Number.isInteger(to) && hearQuote(to, k)) got.q++;
    const pin = (ref) => { if (!st.s.board.pins[ref]) st.s.board.pins[ref] = {}; };
    for (const i of d.l || []) {
      const l = cur.links[i]; if (!l) continue;
      const k = linkKey(l); if (st.s.board.links.includes(k)) continue;
      st.s.board.links.push(k); pin(l.a); pin(l.b); got.l++;
    }
    got.w = wallIn(d.w); got.n = notesIn(d.n); eventsIn(d.e);
    got.th = theoryIn(d.th); got.cl = callIn(d.cl); got.lb = labIn(d.lb); got.ng = nightIn(d.ng); if ((d.vd === 2 || d.vd === 3) && !st.s.verdict) st.s.verdict = d.vd;
    for (const i of d.r || []) st.s.cleared[i] = true;
    (d.h || []).forEach((n, i) => { if (n > (+st.s.teamHints?.[i] || 0)) (st.s.teamHints ||= {})[i] = Math.min(3, +n); });
    if (d.a?.length) st.s.accused = [...new Set([...(st.s.accused || []), ...d.a])];
    st.save();
    return got;
  }
  function copyText(t, ok) {
    const done = () => { flash(ok); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(t).then(done, () => fallbackCopy(t, done)); else fallbackCopy(t, done);
  }
  function fallbackCopy(t, done) { const ta = $("#sync-out"); ta.value = t; ta.select(); try { document.execCommand("copy"); done(); } catch { flash("Select the code and copy it manually."); } }
  function openSync(incoming) {
    $("#sync-swap").hidden = !cur; $("#sync-swap").open = !!incoming;
    if (!cur) { $("#sync").hidden = false; document.body.classList.add("noscroll"); modalOpen($("#sync")); liveBox(); return; }
    const code = makeCode(), url = location.origin + location.pathname + `#/${cur.c.id}/sync/${code}`;
    $("#sync-out").value = code; $("#sync-in").value = incoming ? "DD1." + String(incoming).replace(/^DD1\./, "") : ""; $("#sync-msg").textContent = incoming ? "Your partner sent you progress. Merge it?" : ""; $("#sync-msg").className = "msg";
    $("#sync-copy").onclick = () => copyText(code, "Code copied. Send it to your partner.");
    $("#sync-link").onclick = () => copyText(url, "Link copied. Send it to your partner.");
    $("#sync-merge").onclick = async () => {
      const m = $("#sync-msg"); m.className = "msg"; m.textContent = "Merging…";
      try {
        const got = await mergeCode($("#sync-in").value);
        const parts = [got.o && `${got.o} objective${got.o > 1 ? "s" : ""}`, got.q && `${got.q} interview answer${got.q > 1 ? "s" : ""}`, got.x && `${got.x} cracked lie${got.x > 1 ? "s" : ""}`, got.l && `${got.l} connection${got.l > 1 ? "s" : ""}`].filter(Boolean);
        closeSync(); flash(parts.length ? "Caught up: " + parts.join(", ") + "." : "You're already up to date.");
        location.hash = `#/${cur.c.id}/briefing`; route();
      } catch (e) { m.className = "msg bad"; m.textContent = e.message; }
    };
    $("#sync").hidden = false; document.body.classList.add("noscroll"); modalOpen($("#sync"));
    liveBox();
  }
  function closeSync() {
    $("#sync").hidden = true; document.body.classList.remove("noscroll"); modalClose();
    if (location.hash.includes("/sync/") && cur) history.replaceState(null, "", `#/${cur.c.id}/briefing`);
  }
  $("#sync").addEventListener("click", (e) => { if (e.target.closest("[data-sclose]")) closeSync(); });

  // ---------- live play: one shared room on Firebase, for every case ----------
  // rooms/CODE/players/UID = { role, c: the case that player has open ("" in the archive), at }
  // rooms/CODE/p/CASE/UID  = { code, who, at }: each player's progress code, per case.
  // Whichever case you open, you merge your partner's code for it. Merging only ever adds,
  // so the two always end up with the same state in every case.
  const FB = {
    apiKey: "AIzaSyBp-9lEhGMnPDZPlbvYrBr_sAvdSCajm48",
    authDomain: "detective-duo-web.firebaseapp.com",
    databaseURL: "https://detective-duo-web-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "detective-duo-web",
    appId: "1:25086322035:web:39304e4427489843b39106",
  };
  // reCAPTCHA Enterprise site key for App Check (public, like the config above). Empty = not set up yet.
  const APPCHECK_KEY = "6Lelg0MuAAAAABYf1PPmqoOIctNfgOPamLXC_Nc7";
  const FBV = "12.6.0", ROOM_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let fb = null, fbLoading = null, live = null, liveTimer = 0, liveQueue = Promise.resolve(), liveResumed = false;
  function fbInit() {
    if (window.TEST_DB) fb = window.TEST_DB; // tools/test.mjs stands in a database held in memory
    if (fb) return Promise.resolve(fb);
    if (!FB.databaseURL) return Promise.reject(new Error("Live play isn't switched on yet."));
    return (fbLoading ||= (async () => {
      const base = `https://www.gstatic.com/firebasejs/${FBV}/`;
      const [{ initializeApp }, A, D] = await Promise.all(["firebase-app.js", "firebase-auth.js", "firebase-database.js"].map((f) => import(base + f)));
      const app = initializeApp(FB);
      if (APPCHECK_KEY) {
        const K = await import(base + "firebase-app-check.js");
        K.initializeAppCheck(app, { provider: new K.ReCaptchaEnterpriseProvider(APPCHECK_KEY), isTokenAutoRefreshEnabled: true });
      }
      const cred = await A.signInAnonymously(A.getAuth(app));
      fb = { db: D.getDatabase(app), uid: cred.user.uid, D };
      return fb;
    })().catch((e) => { fbLoading = null; console.warn("live:", e); throw new Error("Couldn't reach the live server. Check your connection and try again."); }));
  }
  const roomRef = (path) => fb.D.ref(fb.db, `rooms/${live ? live.code : ""}${path || ""}`);
  const partner = () => live && Object.values(live.others)[0];
  const caseName = (id) => cases.find((x) => x.id === id)?.title || "another case";
  const pWho = (p) => (p && (p.role === "A" || p.role === "B") ? `Detective ${p.role}` : "Your partner");
  const inviteUrl = () => location.origin + location.pathname + `#/live/${live.code}`;
  const liveSave = () => localStorage.setItem("dd:live", JSON.stringify({ code: live.code, role: live.role }));
  async function liveStart() {
    const { D, db } = await fbInit();
    let code = "";
    for (let k = 0; k < 6; k++) {
      code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ROOM_ABC[b % ROOM_ABC.length]).join("");
      if (!(await D.get(D.ref(db, `rooms/${code}`))).exists()) break;
    }
    await D.set(D.ref(db, `rooms/${code}/c`), "*");
    await liveEnter(code, role() === "B" ? "B" : "A");
    route(true);
  }
  async function liveJoin(raw) {
    const code = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 4) throw new Error("Room codes are 6 letters or numbers."); // 4: rooms opened before codes got longer
    const { D, db, uid } = await fbInit();
    const snap = await D.get(D.ref(db, `rooms/${code}`));
    if (!snap.exists()) throw new Error("No room with that code. Check it with your partner.");
    const them = Object.entries(snap.val().players || {}).filter(([u]) => u !== uid).map(([, p]) => p)[0];
    const mine = them && (them.role === "A" || them.role === "B") ? (them.role === "A" ? "B" : "A") : role() === "A" ? "A" : "B";
    await liveEnter(code, mine);
    // joining from the archive: follow your partner into the case they have open
    if (!cur && them?.c && cases.some((x) => x.id === them.c)) { closeSync(); location.hash = `#/${them.c}`; }
    else route(true);
  }
  // A room has two seats. The database rules only let a seated player write, so a third person can't get in.
  const FULL = "That room already has two detectives.";
  async function takeSeat(code) {
    const { D, db, uid } = fb;
    const room = (await D.get(D.ref(db, `rooms/${code}`))).val() || {};
    if (Object.keys(room.players || {}).filter((u) => u !== uid).length >= 2) throw new Error(FULL);
    const seats = room.seats || {};
    for (const n of ["1", "2"].sort((a, b) => (seats[b] === uid) - (seats[a] === uid))) {
      if (seats[n] && seats[n] !== uid) continue;
      const ref = D.ref(db, `rooms/${code}/seats/${n}`);
      try { await D.set(ref, uid); return ref; } catch { /* just taken, or the database still has the rules without seats */ }
    }
    return null;
  }
  // take a seat and show up in the room; again after every reconnect, since the server clears both when we drop
  async function sit(room) {
    const { D, uid } = fb;
    const seat = await takeSeat(room.code);
    const me = D.ref(fb.db, `rooms/${room.code}/players/${uid}`);
    try { await D.set(me, { role: room.role, c: cur ? cur.c.id : "", s: screen(), at: D.serverTimestamp(), ...room.out }); }
    catch (e) { throw /permission/i.test(e.code || e.message) ? new Error(FULL) : e; }
    D.onDisconnect(me).remove();
    if (seat) D.onDisconnect(seat).remove();
    room.seat = seat;
  }
  async function liveEnter(code, myRole) {
    const { D, uid } = fb;
    const next = { code, role: myRole, others: {}, seen: {}, pending: {}, sent: {}, out: {}, offs: [], first: true };
    liveOff(false);
    await sit(next); // throws if the room is full
    live = next;
    liveSave();
    let dropped = false;
    live.offs.push(D.onValue(D.ref(fb.db, ".info/connected"), (snap) => {
      if (!snap.val()) { dropped = true; return; }
      if (!dropped || live !== next) return;
      dropped = false;
      sit(next).then(() => { if (live === next) { next.sent = {}; livePush(); } })
        .catch((e) => { if (e.message === FULL && live === next) { liveOff(true); flash(FULL); } else console.warn("live rejoin:", e); });
    }));
    live.offs.push(D.onValue(roomRef("/players"), (snap) => {
      if (!live) return;
      const before = partner(), all = snap.val() || {};
      live.others = Object.fromEntries(Object.entries(all).filter(([u]) => u !== uid));
      const now = partner();
      if (now && !before) { flash(`${pWho(now)} joined the room${now.c ? ` (on "${caseName(now.c)}")` : ""}`); }
      else if (!now && before) flash("Your partner left the room");
      else if (now && before && now.c !== before.c && now.c && (!cur || cur.c.id !== now.c)) flash(`${pWho(now)} opened "${caseName(now.c)}"`);
      for (const [u, v] of Object.entries(live.others)) for (const kind of ["show", "ask", "point"]) {
        const x = v[kind], k = kind + "|" + u;
        if (!x || !x.n || live.seen[k] === x.n) continue;
        live.seen[k] = x.n;
        // already there when we arrived: still deliver a recent file or request we haven't opened or dismissed
        if (live.first && (kind === "point" || Date.now() - x.n > RECENT || +localStorage.getItem("dd:done:" + kind) === x.n)) continue;
        fb.D.update(roomRef(`/players/${uid}`), { got: x.n }).catch(() => {}); // tell them it arrived
        const open = !$("#reader").hidden && viewList[openIdx];
        if (kind === "point" && open && cur && cur.c.id === x.c && open.id === x.d) { pointAt(x.b, pWho(v)); continue; }
        showCard = { kind, ...x, who: pWho(v) }; renderShowCard();
      }
      for (const [u, v] of Object.entries(live.others)) {
        const m = v.say;
        if (m?.n && live.seen["say|" + u] !== m.n) { live.seen["say|" + u] = m.n; if (!live.first) hearSay(m, v); }
        const dr = v.drag;
        if (dr?.n && live.seen["drag|" + u] !== dr.n) { live.seen["drag|" + u] = dr.n; if (!live.first) board.theirs?.(dr, v.role === "A" || v.role === "B" ? `Det. ${v.role}` : "Partner"); }
        const g = v.sign;
        if (g?.n && live.seen["sign|" + u] !== g.n) {
          live.seen["sign|" + u] = g.n;
          if (!$("#accuse") && cur && cur.c.id === g.c && !live.used?.has(g.n)) { flash(`${pWho(v)} has signed the warrant. Make your accusation to sign yours.`); }
        }
      }
      checkSigns();
      for (const v of Object.values(live.others)) {
        const sent = v.got && Object.values(live.out).find((m) => m.n === v.got);
        if (sent && live.acked !== v.got) { live.acked = v.got; flash(`${pWho(v)} got "${sent.t}"`); }
      }
      live.first = false;
      liveChip(); liveBox(); liveHome(); showBtn();
    }));
    live.offs.push(D.onValue(roomRef("/p"), (snap) => {
      if (!live) return;
      for (const [cid, byUser] of Object.entries(snap.val() || {})) {
        for (const [u, v] of Object.entries(byUser || {})) {
          const k = cid + "|" + u;
          if (u === uid || !v || !v.code || live.seen[k] === v.code) continue;
          live.seen[k] = v.code; (live.pending[cid] ||= {})[u] = v;
        }
      }
      liveDrain();
    }));
    livePush(); liveChip(); liveBox(); liveHome();
  }
  function liveOff(forget) {
    if (live) {
      live.offs.forEach((f) => f());
      if (fb) {
        const me = roomRef(`/players/${fb.uid}`), room = roomRef(), alone = !partner();
        // last one out: drop your own entry first, then the room (the rules only let an empty room be deleted)
        fb.D.onDisconnect(me).cancel();
        const seat = live.seat;
        if (seat) fb.D.onDisconnect(seat).cancel();
        fb.D.remove(me).then(() => (forget && alone ? fb.D.remove(room) : seat && fb.D.remove(seat))).catch(() => {});
      }
    }
    live = null; clearTimeout(liveTimer); showCard = null; renderShowCard(); showBtn();
    if (forget) localStorage.removeItem("dd:live");
    liveChip(); liveBox(); liveHome();
  }
  // a case was just opened: in a room you keep the same detective letter in every case
  function liveCase() {
    if (!live || !cur) return;
    const s = cur.st.s;
    if (s.role !== live.role || !s.modeSet) { s.role = live.role; s.modeSet = true; cur.st.save(); }
    livePush();
  }
  function liveDirty(caseId) {
    if (!live || !cur || cur.c.id !== caseId) return;
    clearTimeout(liveTimer); liveTimer = setTimeout(livePush, 350);
  }
  function livePush() {
    if (!live || !fb) return;
    const { D, uid } = fb;
    // switching letter from a case header while in a room switches it for the whole room
    if (cur && (role() === "A" || role() === "B") && role() !== live.role) { live.role = role(); liveSave(); }
    D.update(roomRef(`/players/${uid}`), { role: live.role, c: cur ? cur.c.id : "", s: screen() }).catch(() => {});
    if (!cur) return;
    const cid = cur.c.id, code = makeCode();
    if (code === live.sent[cid]) return;
    live.sent[cid] = code;
    D.set(roomRef(`/p/${cid}/${uid}`), { code, who: live.role, at: D.serverTimestamp() }).catch((e) => console.warn("live push:", e));
  }
  // redraw for a partner's news without losing what you're in the middle of typing
  function redrawKeepingInput() {
    const at = document.activeElement, id = at && at.closest("#app") ? at.id : "", span = id && at.selectionStart != null ? [at.selectionStart, at.selectionEnd] : null;
    const drafts = [...document.querySelectorAll("#app .obj[data-i]")].map((b) => { const f = $("form", b), x = $("input", f); return { i: b.dataset.i, v: x.value, open: !f.hidden, focus: at === x, span: [x.selectionStart, x.selectionEnd] }; });
    route(true);
    for (const d of drafts) {
      const b = $(`#app .obj[data-i="${d.i}"]`); if (!b) continue;
      const f = $("form", b), x = $("input", f);
      x.value = d.v;
      if (d.open) { f.hidden = false; const t = $(".typeit", b); if (t) t.hidden = true; }
      if (d.focus) { x.focus({ preventScroll: true }); x.setSelectionRange(...d.span); }
    }
    const back = id && document.getElementById(id);
    if (back) { back.focus({ preventScroll: true }); if (span) back.setSelectionRange(...span); }
  }
  const noteTold = {}; // file → when you last heard about its note
  function liveDrain() {
    if (!live || !cur) return;
    const cid = cur.c.id, items = Object.entries(live.pending[cid] || {});
    delete live.pending[cid];
    for (const [u, v] of items) liveQueue = liveQueue.then(async () => {
      if (!live) return;
      if (!cur || cur.c.id !== cid) { (live.pending[cid] ||= {})[u] ||= v; return; } // left the case: merge next time it opens
      let got;
      const clr0 = JSON.stringify(cur.st.s.cleared);
      try { got = await mergeCode(v.code); } catch (e) { console.warn("live merge:", e); return; }
      const typing = document.activeElement && document.activeElement.matches("#app input, #app textarea");
      if (!got.o && !got.q && !got.x && !got.l && !got.n.length && clr0 !== JSON.stringify(cur.st.s.cleared) && !typing) redrawKeepingInput();
      const who = v.who === "A" || v.who === "B" ? `Detective ${v.who}` : "Your partner", news = [];
      if (got.o) news.push(got.o === 1 ? "solved an objective" : `solved ${got.o} objectives`);
      if (got.q && !got.x) news.push("questioned a suspect");
      if (got.x) news.push(got.x === 1 ? "cracked a lie" : `cracked ${got.x} lies`);
      if (got.l) news.push("linked clues on the board");
      // a note arrives in pieces as it's typed: tell you about a file once, not at every pause
      const fresh = got.n.filter((id) => id[0] !== "-" && !(Date.now() - (noteTold[id] || 0) < 60e3));
      got.n.forEach((id) => (noteTold[id.replace(/^-/, "")] = Date.now()));
      if (fresh.length) news.push("left a note on a file");
      if (got.w) board.refresh?.();
      if (got.cl) { $("#extra")?._call?.(); callbar(); if (!$("#extra")) news.push("asked a question on the phone"); }
      if (got.ng) $("#extra")?._night?.();
      if (got.lb) { $("#extra")?._lab?.(); if (!$("#extra")) news.push("sent something to the lab"); if (location.hash.endsWith("/evidence") && $("#lab-open")) $("#lab-open").outerHTML = labBtn(); }
      if (got.th) {
        $("#accuse")?._theory();
        if (!$("#accuse") && !(Date.now() - (noteTold.theory || 0) < 60e3)) news.push("worked on the theory board");
        noteTold.theory = Date.now();
      }
      if (got.n.length && !$("#reader").hidden && viewList[openIdx]) drawStickies(viewList[openIdx]);
      if (got.n.length && !news.length) redrawKeepingInput(); // the list shows the note's words
      if (news.length) { flash(`${who} ${news.join(" and ")}`); redrawKeepingInput(); }
    });
  }
  // where I am, in a word: "briefing", "evidence", "talk:2", "doc", "accuse"…
  function screen() {
    if (!cur) return "";
    if ($("#accuse")) return "accuse";
    if (!$("#reader").hidden) return "doc";
    const [, , tab, sub] = location.hash.split("/");
    return tab === "talk" ? `talk:${+sub}` : tab || "briefing";
  }
  const shareScreen = () => { if (live && fb) fb.D.update(roomRef(`/players/${fb.uid}`), { s: screen() }).catch(() => {}); };
  const DOING = { briefing: "reading the briefing", evidence: "looking through the evidence", doc: "reading a file", suspects: "looking over the suspects", board: "at the board", objectives: "on the goals", accuse: "making an accusation" };
  // only for a partner on the same case: suspects are looked up in the case you both have open
  function doing(p) {
    if (!p?.s || !cur || p.c !== cur.c.id) return "";
    const talk = p.s.startsWith("talk:") && cur.c.suspects[+p.s.slice(5)];
    return talk ? (p.s === screen() ? "in the room with you" : `interviewing ${talk.name}`) : DOING[p.s] || "";
  }
  function liveChip() {
    const prog = $(".casehead .progress");
    $("#livechip")?.remove(); $("#whereis")?.remove();
    if (!prog || !live) return;
    const p = partner(), now = doing(p);
    if (now) prog.insertAdjacentHTML("afterend", `<p class="whereis" id="whereis">${esc(pWho(p))} is ${esc(now)}</p>`);
    prog.insertAdjacentHTML("beforeend", `<button type="button" class="livechip ${p ? "on" : ""}" id="livechip" aria-label="Live room ${live.code}. ${p ? "Partner connected" : "Waiting for partner"}"><i aria-hidden="true"></i>Live<span class="l-long"> · ${live.code}</span></button>`);
    $("#livechip").onclick = () => openSync();
  }
  // the room strip on the archive page
  function liveHome() {
    const el = $("#homelive"); if (!el) return;
    if (!live) {
      el.innerHTML = `<button type="button" class="btn small" id="home-live">${icon("share")} Play together</button>${canInstall() ? `<button type="button" class="btn small" id="home-install">${icon("briefing")} Install the app</button>` : ""}`;
      $("#home-live").onclick = () => openSync();
      if ($("#home-install")) $("#home-install").onclick = installApp;
      return;
    }
    const p = partner();
    el.innerHTML = `<button type="button" class="livechip ${p ? "on" : ""}" id="home-chip"><i aria-hidden="true"></i>Live · ${live.code}</button>
      <span class="homelive-t">${!p ? "Waiting for your partner" : p.c ? `${pWho(p)} is on <a href="#/${esc(p.c)}">${esc(caseName(p.c))} →</a>` : `${pWho(p)} is in the archive`}</span>`;
    $("#home-chip").onclick = () => openSync();
  }
  function liveBox() {
    const box = $("#live-box"); if (!box || $("#sync").hidden) return;
    if (live) {
      const p = partner(), clash = p && p.role === live.role, away = p && p.c && (!cur || cur.c.id !== p.c);
      const where = !p ? "" : p.c ? (cur && cur.c.id === p.c ? " You're on the same case." : ` They're on <b>${esc(caseName(p.c))}</b>.`) : " They're in the archive.";
      box.innerHTML = `<div class="live-on"><p class="live-h"><i class="dot ${p ? "on" : ""}" aria-hidden="true"></i>Room <b class="roomcode">${live.code}</b><span class="live-me">You: Detective ${live.role}</span></p>
        <p class="meta">${p ? `${pWho(p)} is connected.${where} The room covers every case, so progress syncs in whichever one you open.` : "Waiting for your partner. They tap <b>Play together</b> and enter the code, or open your invite link. The room covers every case."}</p>
        ${clash ? `<p class="msg err">You're both Detective ${live.role}. One of you should switch from a case header.</p>` : ""}
        <div class="live-row">${away ? `<a class="btn small gold" href="#/${esc(p.c)}" id="live-go">Go to ${esc(caseName(p.c))}</a>` : ""}<button class="btn small ${away ? "" : "gold"}" id="live-copy">Copy invite link</button><button class="btn small" id="live-leave">Leave room</button></div></div>`;
      if ($("#live-go")) $("#live-go").onclick = () => closeSync();
      $("#live-copy").onclick = () => copyText(inviteUrl(), "Invite link copied. Send it to your partner.");
      $("#live-leave").onclick = () => { liveOff(true); flash("You left the live room"); };
    } else {
      box.innerHTML = `<p class="meta">Play live on two devices. One room covers every case: new files, cracked lies and board links appear for both of you the moment either of you finds them.</p>
        <div class="live-acts"><button class="btn small gold" id="live-start">Start a live room</button>
        <span class="live-or" aria-hidden="true">or</span>
        <form class="live-join" id="live-join"><input id="live-code" maxlength="6" placeholder="ROOM CODE" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room code"><button class="btn small" type="submit">Join</button></form></div>
        <p class="msg" id="live-msg" aria-live="polite"></p>`;
      const msg = (t, err) => { const m = $("#live-msg"); if (m) { m.textContent = t; m.className = "msg" + (err ? " err" : ""); } };
      $("#live-start").onclick = async () => { msg("Opening a room…"); try { await liveStart(); } catch (e) { msg(e.message, true); } };
      $("#live-join").onsubmit = (e) => { e.preventDefault(); liveJoinUI($("#live-code").value); };
    }
  }
  async function liveJoinUI(code) {
    liveBox();
    const m = $("#live-msg"); if (m) { m.textContent = "Joining…"; m.className = "msg"; }
    try { await liveJoin(code); }
    catch (e) { const m2 = $("#live-msg"); if (m2) { m2.textContent = e.message; m2.className = "msg err"; } else flash(e.message); }
  }
  async function liveResume() {
    if (liveResumed) return; liveResumed = true;
    let saved = null; try { saved = JSON.parse(localStorage.getItem("dd:live") || "null"); } catch { /* ignore */ }
    if (!saved?.code || live || !FB.databaseURL) return;
    try {
      const { D, db } = await fbInit();
      if (!(await D.get(D.ref(db, `rooms/${saved.code}`))).exists()) { localStorage.removeItem("dd:live"); return; }
      if (!live) { await liveEnter(saved.code, saved.role === "B" ? "B" : "A"); if (cur) route(true); }
    } catch (e) { console.warn("live resume:", e); }
  }

  // ---------- the interrogation room (live) ----------
  // players/UID/say = { c, si, q | x+d | d+k, n }  what was just asked or slid across the table
  const liveSay = (si, what) => { if (live && fb && cur) fb.D.update(roomRef(`/players/${fb.uid}`), { say: { c: cur.c.id, si: +si, ...what, n: Date.now() } }).catch(() => {}); };
  async function hearSay(m, p) {
    if (m.q === "~call") {
      if (cur && cur.c.id === m.c && !$("#accuse") && !$("#extra") && extra("call")) openCall();
      return;
    }
    if (!cur || cur.c.id !== m.c || !isSuspect(m.si)) return; // the progress code brings it later
    const si = m.si, by = p.role === "A" || p.role === "B" ? p.role : undefined, T = talkState(si), before = T.log.length;
    const it = cur.talks[si].find((x) => x.id === (m.q || m.x));
    const tone = typeof m.q === "string" && m.q[0] === "~" ? m.q.slice(1) : "";
    const added = isQuote(m.qt) ? hearQuote(si, m.qt, by) : tone ? hearTone(si, tone.replace("2", ""), (by || "S") + (tone.endsWith("2") ? "2" : ""), by) : m.q ? it && hear(si, it, by) : m.x ? it && hearCrack(si, it, by, m.d) : hearMiss(si, m.d, m.k, by);
    if (!added) return;
    cur.st.save();
    const watching = () => location.hash.endsWith(`/talk/${si}`) && cur && cur.c.id === m.c;
    if (!watching() || busy) return;
    // play it out as it happened: the question or exhibit, a pause while they answer, then the answer
    const hold = Math.max(0, T.log.length - Math.max(before, 1) - 1); // the question shows, the replies wait
    talkView($("#pane"), si, hold);
    if (hold) {
      const chat = $("#chat"), who = cur.c.suspects[si].name.split(/\s+/).pop().toUpperCase();
      chat.insertAdjacentHTML("beforeend", `<div class="msg them typing"><b class="spk">${esc(who)}:</b> <span class="cursor"></span></div>`);
      chat.lastElementChild.scrollIntoView({ block: "nearest" });
      await sleep(900);
      if (!watching()) return;
      if (m.x) freshCrack = true;
      talkView($("#pane"), si);
    }
    if (m.x) { navigator.vibrate?.(220); flash("Breakthrough! They're rattled."); }
  }

  // ---------- show your partner a file (live room) ----------
  // Sent on your own player entry, so no new database paths:
  //   players/UID/show = { c, d, t, n }  "look at this file" (n is fresh each time, so the same file can be shown twice)
  //   players/UID/ask  = { c, d, t, n }  "can you show me this one?"
  // Your partner gets a small card at the top of the screen and opens it when they're ready.
  let showCard = null, shownBy = "";
  const RECENT = 10 * 60e3;
  const doneCard = () => { if (showCard) localStorage.setItem("dd:done:" + showCard.kind, showCard.n); showCard = null; renderShowCard(); };
  // resolves true once the server has it; the toast says so, or says why not
  async function liveSend(kind, d, ok, extra) {
    if (!live || !fb || !cur) return false;
    const msg = { c: cur.c.id, d: d.id, t: d.title, n: Date.now(), ...extra };
    live.out[kind] = msg; // kept so a reconnect puts it back
    const slow = setTimeout(() => flash("Not sent yet. It'll go through when you're back online."), 4000);
    try { await fb.D.update(roomRef(`/players/${fb.uid}`), { [kind]: msg }); flash(ok); return true; }
    catch (e) { console.warn(`live ${kind}:`, e); flash("Couldn't send that. Reload and try again."); return false; }
    finally { clearTimeout(slow); }
  }
  function renderShowCard() {
    $("#showcard")?.remove();
    const s = showCard; if (!s || !live) return;
    const here = cur && cur.c.id === s.c, from = here ? "" : ` <span class="sc-from">from ${esc(caseName(s.c))}</span>`;
    const el = document.createElement("div");
    el.id = "showcard"; el.className = "showcard"; el.setAttribute("role", "status");
    el.innerHTML = s.kind === "show"
      ? `<span class="sc-ico" aria-hidden="true">${icon("evidence")}</span><p><b>${esc(s.who)}</b> is showing you <b>${esc(s.t)}</b>${from}</p><button class="btn small gold" id="sc-go">${!here ? "Go there" : !$("#reader").hidden && !shownBy ? "Put it beside mine" : "Open"}</button><button class="sc-x" id="sc-x" aria-label="Dismiss">✕</button>`
      : s.kind === "point"
      ? `<span class="sc-ico" aria-hidden="true">${icon("clip")}</span><p><b>${esc(s.who)}</b> is pointing at ${s.b < 0 ? "a spot in a photo" : "a line"} in <b>${esc(s.t)}</b>${from}</p><button class="btn small gold" id="sc-go">${here ? "Look" : "Go there"}</button><button class="sc-x" id="sc-x" aria-label="Dismiss">✕</button>`
      : `<span class="sc-ico" aria-hidden="true">${icon("share")}</span><p><b>${esc(s.who)}</b> asks to see <b>${esc(s.t)}</b>${from}</p><button class="btn small gold" id="sc-go">${here ? "Show it" : "Go there"}</button><button class="sc-x" id="sc-x" aria-label="Dismiss">✕</button>`;
    document.body.append(el);
    $("#sc-x").onclick = doneCard;
    $("#sc-go").onclick = () => {
      if (!cur || cur.c.id !== s.c) { s.go = true; location.hash = `#/${s.c}`; return; }
      showCardAct();
    };
  }
  function showCardAct() {
    const s = showCard; if (!s || !cur || cur.c.id !== s.c) return;
    s.go = false;
    const d = cur.docs.find((x) => x.id === s.d && x.title === s.t);
    if (!d) return flash("Still catching up with your partner's progress. Try again in a moment.");
    doneCard();
    if (s.kind === "point") {
      if (held(d)) openDoc(d.id); else { hitQ = ""; viewList = [d]; openIdx = 0; shownBy = s.who; showDoc(); }
      pointAt(s.b, s.who);
    } else if (s.kind === "show") {
      const open = !$("#reader").hidden && viewList[openIdx];
      if (open && open.id !== d.id && !shownBy) { cmp = { id: d.id, by: held(d) ? "" : s.who }; showDoc(); }
      else { hitQ = ""; viewList = [d]; openIdx = 0; shownBy = s.who; showDoc(); }
    }
    else { liveSend("show", d, `Sent "${d.title}" to ${s.who}`); }
  }
  // the "Show partner" button in the reader: only for your own files, while your partner is in the room
  function showBtn() {
    const sb = $("#docshow"); if (!sb) return;
    const d = !$("#reader").hidden && viewList[openIdx], p = partner();
    const can = !!(d && p && cur && held(d) && !shownBy);
    sb.hidden = !can; if (!can) return;
    sb.disabled = false;
    sb.innerHTML = `${icon("share")}<span class="l-long">Show ${esc(pWho(p).replace("Your partner", "partner"))}</span><span class="l-short">Show</span>`;
    sb.onclick = async () => {
      sb.disabled = true;
      if (!(await liveSend("show", d, `Sent "${d.title}" to ${pWho(p)}`))) return showBtn();
      sb.innerHTML = `${icon("check")}<span class="l-long">Sent</span><span class="l-short">Sent</span>`;
      setTimeout(showBtn, 4000); // then it can be sent again, in case they missed it
    };
  }

  // ---------- point at a line (live room) ----------
  // Tap a passage in a file and a small "Point this out" chip appears. Your partner sees the passage light up:
  // straight away if they have that file open, otherwise from a card. Passages are counted the same way on both
  // phones (the n-th paragraph, list item, row… of the file), so only the number travels.
  const POINT_SEL = "p, li, tr, dd, dt, blockquote, figcaption, h4, pre";
  let pointEl = null, pointTop = 0;
  const pointBlocks = () => [...($("#reader-doc article")?.querySelectorAll(POINT_SEL) || [])];
  const spotCode = (i, x, y) => -(1 + i * 1e6 + Math.round(x * 999) * 1000 + Math.round(y * 999));
  const photoSpot = (b) => { const v = -b - 1; return { i: Math.floor(v / 1e6), x: Math.floor((v % 1e6) / 1000) / 999, y: (v % 1000) / 999 }; };
  function spotAt(b, who, zoom = true) {
    const { i, x, y } = photoSpot(+b), btn = $("#reader-doc article")?.querySelectorAll(".zoomin")[i];
    if (!btn || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    document.querySelectorAll("#reader-doc .spot").forEach((s) => s.remove());
    document.querySelectorAll("#reader-doc .zoomin[data-spot]").forEach((s) => delete s.dataset.spot);
    btn.dataset.spot = [x, y, who ? who.replace("Detective ", "Det. ") : "You"].join("|");
    const s = document.createElement("span");
    s.className = "spot" + (who ? "" : " mine"); s.style.left = x * 100 + "%"; s.style.top = y * 100 + "%"; s.setAttribute("aria-hidden", "true");
    btn.append(s);
    if (who) btn.scrollIntoView({ block: "center" });
    if (zoom && who) openZoom($("img", btn), btn, true);
  }
  function pointAt(b, who) {
    if (+b < 0) return spotAt(b, who);
    const el = pointBlocks()[+b]; if (!el) return;
    document.querySelectorAll("#reader-doc .pointed").forEach((x) => { x.classList.remove("pointed", "mine"); delete x.dataset.by; });
    el.classList.add("pointed"); if (!who) el.classList.add("mine");
    el.dataset.by = who ? `${who.replace("Detective ", "Det. ")} is pointing here` : "You pointed here";
    requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }));
  }
  function hidePointChip() { $("#pointchip").hidden = true; pointEl?.classList.remove("pointing"); pointEl = null; }
  $("#reader-doc").addEventListener("click", (e) => {
    const was = pointEl; hidePointChip();
    if (!live || !partner() || !cur || e.target.closest("button, a, img, input, textarea")) return;
    const sel = getSelection(); if (sel && !sel.isCollapsed) return;
    const el = e.target.closest(POINT_SEL);
    if (!el || !$("#reader-doc article")?.contains(el) || el === was || !el.textContent.trim()) return;
    pointEl = el; el.classList.add("pointing"); pointTop = $(".reader-box", $("#reader")).scrollTop;
    const chip = $("#pointchip"); chip.hidden = false;
    $("#pointgo").innerHTML = `${icon("clip")} Point out to ${esc(pWho(partner()).replace("Your partner", "partner"))}`;
    const r = el.getBoundingClientRect(), cw = chip.offsetWidth, ch = chip.offsetHeight;
    chip.style.left = Math.max(8, Math.min(innerWidth - cw - 8, e.clientX - cw / 2)) + "px";
    chip.style.top = Math.max(8, Math.min(innerHeight - ch - 70, (e.clientY - r.top > 40 ? e.clientY - ch - 14 : r.top - ch - 8))) + "px";
  });
  $("#pointchip").addEventListener("pointerdown", (e) => e.preventDefault());
  $("#pointgo").onclick = () => {
    const d = viewList[openIdx], el = pointEl, b = pointBlocks().indexOf(el);
    hidePointChip(); if (!d || b < 0) return;
    pointAt(b, "");
    liveSend("point", d, `Pointed it out to ${pWho(partner())}`, { b });
  };
  // a real scroll puts the chip away; the tail of a flick under the tap doesn't
  $(".reader-box", $("#reader")).addEventListener("scroll", (e) => { if (!$("#pointchip").hidden && Math.abs(e.target.scrollTop - pointTop) > 40) hidePointChip(); }, { passive: true });

  // ---------- Back button ----------
  // An open file (and a zoomed photo on top of it) gets its own history entry, so a phone's Back closes it
  // instead of leaving the page behind it.
  let layerHash = "";
  const pushLayer = (name) => { layerHash = location.hash; history.pushState({ layer: name }, ""); };
  const popLayer = (name) => { if (history.state?.layer === name) history.back(); };
  addEventListener("popstate", (e) => {
    const layer = e.state?.layer, moved = location.hash !== layerHash; // a real page change is the router's job
    if (layer && $("#reader").hidden && $("#zoom").hidden) return history.back(); // left over from a closed file: skip it
    if (moved) return;
    if (!$("#zoom").hidden && layer !== "zoom") hideZoom();
    if (!layer) hideDoc();
  });

  // ---------- document reader ----------
  let openIdx = -1, viewList = [], hitQ = "";
  // compare: a second file beside the open one { id, by } (by: who showed it to you, if it's theirs)
  let cmp = null;
  const docArticle = (d) => `<article class="doc ${d.kind}"><div class="doc-tag"><span class="exh-no">Exhibit ${String(cur.docs.indexOf(d) + 1).padStart(2, "0")}</span><span class="doc-kind">${KIND[d.kind] || ""}</span></div><h3>${esc(d.title)}</h3><div class="meta">${d.meta}</div>${d.body}</article>`;
  function cmpHtml(main) {
    const d = cmp && cur.docs.find((x) => x.id === cmp.id);
    if (!d || d.id === main.id) { cmp = null; return ""; }
    if (held(d) && !cur.st.s.read[d.id]) { cur.st.s.read[d.id] = true; cur.st.save(); }
    return `<section class="cmp" aria-label="Side by side: ${esc(d.title)}"><div class="cmp-head"><span>${cmp.by ? `${esc(cmp.by)}’s file` : "Side by side"}</span><button type="button" class="cmp-swap" aria-label="Read this one in full">Swap</button><button type="button" class="cmp-x" aria-label="Close the second file">${icon("x")}</button></div><div class="cmp-body">${docArticle(d)}</div></section>`;
  }
  function openDoc(id, q) {
    hitQ = (q || "").trim().toLowerCase(); shownBy = "";
    viewList = cur.docs.filter(held).sort((a, b) => b.stage - a.stage);
    openIdx = viewList.findIndex((d) => d.id === id);
    showDoc();
  }
  function showDoc() {
    stickIt();
    const d = viewList[openIdx], { st } = cur;
    $("#reader-doc").innerHTML = (shownBy ? `<p class="shownby">${icon("share")} Shown to you by ${esc(shownBy)}</p>` : "") + docArticle(d) + `<div class="stickies" id="stickies"></div>` + cmpHtml(d);
    $("#reader").classList.toggle("split", !!cmp);
    const cb = $("#doccmp");
    cb.innerHTML = cmp ? `${icon("x")}<span class="l-long">Close compare</span><span class="l-short">Uncompare</span>` : `${icon("doc")}<span class="l-long">Compare</span><span class="l-short">Compare</span>`;
    cb.setAttribute("aria-pressed", String(!!cmp));
    if (cmp) {
      $(".cmp-x").onclick = () => { cmp = null; showDoc(); };
      $(".cmp-swap").onclick = () => {
        const other = cur.docs.find((x) => x.id === cmp.id), at = viewList.findIndex((x) => x.id === other.id);
        if (at < 0 || cmp.by) { flash("That one is your partner's. Ask them to show it to you on its own."); return; }
        cmp = { id: d.id }; openIdx = at; showDoc();
      };
      const nav = $("#reader .reader-nav"); $(".cmp").style.setProperty("--navh", nav.offsetHeight + "px");
    }
    drawStickies(d);
    const wasOpen = !$("#reader").hidden;
    $("#reader").hidden = false; document.body.classList.add("noscroll"); if (!wasOpen) { modalOpen($("#reader")); pushLayer("reader"); shareScreen(); }
    const pref = "d:" + d.title, pinned = !!st.s.board.pins[pref], pb = $("#docpin");
    const pinLbl = (on) => on ? `${icon("check")}<span class="l-long">On the board</span><span class="l-short">Pinned</span>` : `${icon("board")}<span class="l-long">Pin to board</span><span class="l-short">Pin</span>`;
    pb.innerHTML = pinLbl(pinned); pb.disabled = pinned;
    pb.onclick = () => { st.s.board.pins[pref] = {}; stampPin(pref); st.save(); flash("Pinned to the board"); pb.innerHTML = pinLbl(true); pb.disabled = true; };
    $(".rn-pager").hidden = !!shownBy; showBtn(); hidePointChip();
    $("#pos").textContent = `${openIdx + 1} of ${viewList.length}`; $("#prev").disabled = openIdx <= 0; $("#next").disabled = openIdx >= viewList.length - 1;
    if (held(d) && !st.s.read[d.id]) { st.s.read[d.id] = true; st.save(); }
    $(".reader-box", $("#reader")).scrollTop = 0;
    const touch = matchMedia("(hover: none)").matches;
    $("#reader-doc").querySelectorAll("img.print").forEach((img) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "zoomin"; b.setAttribute("aria-label", "Zoom in on photo: " + (img.alt || d.title));
      img.replaceWith(b); b.append(img);
      b.insertAdjacentHTML("beforeend", `<span class="zbadge" aria-hidden="true">${icon("zoom")} ${touch ? "Tap" : "Click"} to zoom</span>`);
      b.onclick = () => openZoom(img, b);
    });
    if (hitQ) {
      const w = document.createTreeWalker($("#reader-doc article"), NodeFilter.SHOW_TEXT), nodes = [];
      while (w.nextNode()) nodes.push(w.currentNode);
      let first = null;
      for (const node of nodes) {
        const t = node.nodeValue, low = t.toLowerCase();
        let i = low.indexOf(hitQ), last = 0;
        if (i < 0) continue;
        const frag = document.createDocumentFragment();
        while (i >= 0) {
          frag.append(t.slice(last, i));
          const m = document.createElement("mark"); m.className = "hit"; m.textContent = t.slice(i, i + hitQ.length); frag.append(m); first = first || m;
          last = i + hitQ.length; i = low.indexOf(hitQ, last);
        }
        frag.append(t.slice(last)); node.replaceWith(frag);
      }
      if (first && !first.closest("h3")) requestAnimationFrame(() => first.scrollIntoView({ block: "center", behavior: "instant" }));
    }
  }
  function closeDoc() { hideDoc(); popLayer("reader"); }
  function hideDoc() {
    if ($("#reader").hidden) return;
    stickIt();
    $("#reader").hidden = true; document.body.classList.remove("noscroll"); modalClose(); hitQ = ""; shownBy = ""; cmp = null; $("#reader").classList.remove("split"); $("#selbar").hidden = true; hidePointChip();
    shareScreen();
    if (cur) route(true);
  }
  $("#reader").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeDoc(); });
  $("#docnb").innerHTML = `${icon("notebook")}<span class="l-long">Notebook</span><span class="l-short">Notes</span>`;
  $("#docnb").onclick = toggleNotebook;
  $("#doccmp").onclick = () => {
    if (cmp) { cmp = null; return showDoc(); }
    const d = viewList[openIdx]; if (!d) return;
    openPicker((t) => { const o = cur.docs.find((x) => x.title === t); if (o) { cmp = { id: o.id }; showDoc(); } }, "Pick a file to read beside this one. Your partner's files: ask them to show you one while yours is open.", d.id);
  };

  // ---------- photo zoom ----------
  const Z = { s: 1, x: 0, y: 0, pts: new Map(), pinch: null, from: null, tap: 0, moved: false };
  function zApply() {
    const img = $("#zoom-img"), w = img.offsetWidth, h = img.offsetHeight;
    const mx = Math.max(0, (w * Z.s - innerWidth) / 2 + 24), my = Math.max(0, (h * Z.s - innerHeight) / 2 + 24);
    if (Z.s <= 1.001) { Z.x = 0; Z.y = 0; }
    Z.x = Math.min(mx, Math.max(-mx, Z.x)); Z.y = Math.min(my, Math.max(-my, Z.y));
    img.style.transform = `translate(${Z.x}px, ${Z.y}px) scale(${Z.s})`;
    const mk = $("#zoom-mark");
    if (Z.spot) { const r = img.getBoundingClientRect(); mk.hidden = false; mk.style.left = r.left + Z.spot.x * r.width + "px"; mk.style.top = r.top + Z.spot.y * r.height + "px"; mk.dataset.by = Z.spot.by; } else mk.hidden = true;
    $("#zoom").classList.toggle("zoomed", Z.s > 1.01);
    $("#zoom-out").disabled = Z.s <= 1.001; $("#zoom-in").disabled = Z.s >= 4.999;
  }
  function zoomAt(s, qx, qy) {
    s = Math.min(5, Math.max(1, s));
    const lx = (qx - Z.x) / Z.s, ly = (qy - Z.y) / Z.s;
    Z.s = s; Z.x = qx - s * lx; Z.y = qy - s * ly; zApply();
  }
  const zoomBy = (k) => zoomAt(Z.s * k, 0, 0);
  function zoomPointBtn() {
    const b = $("#zoom-point"), can = !!(live && partner() && cur && Z.from?.closest?.("#reader-doc article"));
    b.hidden = !can; if (!can) return;
    b.classList.toggle("on", Z.aim);
    b.textContent = Z.aim ? "Tap the spot…" : "Point";
    b.setAttribute("aria-label", Z.aim ? "Tap the spot to point at, or press again to cancel" : "Point your partner at a spot in this photo");
  }
  function openZoom(img, from, centre) {
    const zi = $("#zoom-img");
    const sp = from?.dataset?.spot?.split("|");
    Z.spot = sp ? { x: +sp[0], y: +sp[1], by: sp[2] } : null; Z.aim = false;
    zi.src = img.currentSrc || img.src; zi.alt = img.alt || "";
    Z.s = 1; Z.x = Z.y = 0; Z.pts.clear(); Z.pinch = null; Z.from = from;
    $("#zoom").hidden = false; pushLayer("zoom");
    const go = () => {
      zApply();
      if (centre && Z.spot) { const w = zi.offsetWidth, h = zi.offsetHeight, sx = (Z.spot.x - 0.5) * w, sy = (Z.spot.y - 0.5) * h; zoomAt(2.2, sx, sy); Z.x -= sx * 1.2; Z.y -= sy * 1.2; zApply(); }
    };
    zoomPointBtn();
    if (zi.complete) go(); else zi.onload = go;
    $("#zoom-x").focus();
  }
  function closeZoom() { hideZoom(); popLayer("zoom"); }
  function hideZoom() {
    if ($("#zoom").hidden) return;
    $("#zoom").hidden = true;
    if (Z.from && Z.from.isConnected) Z.from.focus();
  }
  {
    const stg = $(".zoom-stage"), rel = (x, y) => [x - innerWidth / 2, y - innerHeight / 2];
    $("#zoom-x").innerHTML = icon("x");
    $("#zoom-x").onclick = closeZoom;
    $("#zoom-in").onclick = () => zoomBy(1.6);
    $("#zoom-out").onclick = () => zoomBy(1 / 1.6);
    $("#zoom-point").onclick = () => { Z.aim = !Z.aim; zoomPointBtn(); };
    stg.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(Z.s * Math.exp(-e.deltaY * 0.0018), ...rel(e.clientX, e.clientY)); }, { passive: false });
    stg.addEventListener("pointerdown", (e) => { try { stg.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } Z.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); Z.pinch = null; if (Z.pts.size === 1) Z.moved = false; });
    stg.addEventListener("pointermove", (e) => {
      const prev = Z.pts.get(e.pointerId); if (!prev) return;
      const now = { x: e.clientX, y: e.clientY }; Z.pts.set(e.pointerId, now);
      if (Z.pts.size === 1) {
        if (Math.abs(now.x - prev.x) + Math.abs(now.y - prev.y) > 1) Z.moved = true;
        if (Z.s > 1) { Z.x += now.x - prev.x; Z.y += now.y - prev.y; zApply(); }
        return;
      }
      const [a, b] = [...Z.pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), [mx, my] = rel((a.x + b.x) / 2, (a.y + b.y) / 2);
      Z.moved = true;
      if (!Z.pinch) { Z.pinch = { d, s: Z.s, mx, my }; return; }
      Z.x += mx - Z.pinch.mx; Z.y += my - Z.pinch.my; Z.pinch.mx = mx; Z.pinch.my = my;
      zoomAt(Z.pinch.s * d / Z.pinch.d, mx, my);
    });
    const up = (e) => {
      if (!Z.pts.has(e.pointerId)) return;
      Z.pts.delete(e.pointerId); if (Z.pts.size < 2) Z.pinch = null;
      if (Z.pts.size || Z.moved || e.type === "pointercancel") return;
      if (Z.aim) {
        const r = $("#zoom-img").getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        if (x < 0 || x > 1 || y < 0 || y > 1) return;
        const d = viewList[openIdx], i = [...($("#reader-doc article")?.querySelectorAll(".zoomin") || [])].indexOf(Z.from);
        Z.aim = false; zoomPointBtn(); if (!d || i < 0) return;
        const b = spotCode(i, x, y);
        spotAt(b, "", false); Z.spot = { x, y, by: "You" }; zApply();
        liveSend("point", d, `Pointed it out to ${pWho(partner())}`, { b });
        return;
      }
      const t = performance.now();
      if (t - Z.tap < 320) { Z.tap = 0; zoomAt(Z.s > 1.01 ? 1 : 2.5, ...rel(e.clientX, e.clientY)); } else Z.tap = t;
    };
    stg.addEventListener("pointerup", up); stg.addEventListener("pointercancel", up);
    addEventListener("resize", () => { if (!$("#zoom").hidden) zApply(); });
  }

  // ---------- notebook ----------
  const nbEl = $("#notebook"), nbText = $("#nb-text");
  let nbTimer = 0, noteSel = null;
  function syncNbBtns() { document.querySelectorAll(".nbbtn").forEach((b) => b.setAttribute("aria-pressed", String(!nbEl.hidden))); }
  function saveNb() { clearTimeout(nbTimer); if (!cur || nbEl.dataset.case !== cur.c.id) return; cur.st.s.notebook = nbText.value.slice(0, 20000); cur.st.save(); }
  function fitNb() {
    const vv = window.visualViewport;
    if (!vv || nbEl.hidden || innerWidth > 620) { nbEl.style.bottom = ""; nbEl.style.maxHeight = ""; return; }
    nbEl.style.bottom = Math.max(0, innerHeight - vv.height - vv.offsetTop) + "px"; nbEl.style.maxHeight = (vv.height - 16) + "px";
  }
  function openNotebook() {
    if (!cur) return;
    nbEl.dataset.case = cur.c.id; nbText.value = cur.st.s.notebook || ""; $("#nb-case").textContent = cur.c.title; renderTl();
    nbEl.hidden = false; document.body.classList.add("nb-open"); syncNbBtns(); fitNb();
  }
  function closeNotebook() {
    if (nbEl.hidden) return;
    saveNb(); nbEl.hidden = true; document.body.classList.remove("nb-open"); syncNbBtns();
  }
  function toggleNotebook() { if (nbEl.hidden) { openNotebook(); nbText.focus({ preventScroll: true }); } else closeNotebook(); }
  function noteIt(text, src) {
    if (!cur) return;
    if (nbEl.hidden) openNotebook();
    const q = text.replace(/\s+/g, " ").trim().slice(0, 500), was = nbText.value.replace(/\s+$/, "");
    nbText.value = (was ? was + "\n\n" : "") + `"${q}"\n   (${src})\n`;
    saveNb(); nbText.scrollTop = nbText.scrollHeight;
    nbEl.classList.remove("got"); void nbEl.offsetWidth; nbEl.classList.add("got");
  }
  $("#nb-x").innerHTML = icon("x");
  $("#nb-x").onclick = closeNotebook;
  nbText.addEventListener("input", () => { clearTimeout(nbTimer); nbTimer = setTimeout(saveNb, 400); });
  nbText.addEventListener("blur", saveNb);
  addEventListener("pagehide", saveNb);
  if (window.visualViewport) { visualViewport.addEventListener("resize", fitNb); visualViewport.addEventListener("scroll", fitNb); }
  function placeNoteBtn() {
    const b = $("#selbar"), sel = getSelection(), inReader = !$("#reader").hidden, doc = inReader ? $("#reader-doc") : $("#chat");
    const ok = doc && $("#picker").hidden && sel && sel.rangeCount && !sel.isCollapsed && doc.contains(sel.anchorNode) && doc.contains(sel.focusNode) && sel.toString().trim().length > 1;
    if (!ok) { b.hidden = true; return; }
    const S = !inReader && cur && cur.c.suspects[talkSi];
    noteSel = { text: sel.toString(), src: inReader ? (viewList[openIdx] ? viewList[openIdx].title : "") : S ? `Interview: ${S.name}` : "Interview" };
    const r = sel.getRangeAt(0).getBoundingClientRect(), box = (inReader ? $(".reader-box", $("#reader")) : doc).getBoundingClientRect();
    if (r.bottom < box.top || r.top > box.bottom) { b.hidden = true; return; }
    b.hidden = false;
    const bw = b.offsetWidth, gap = matchMedia("(pointer: coarse)").matches ? 34 : 10;
    b.style.left = Math.max(8, Math.min(innerWidth - bw - 8, r.left + r.width / 2 - bw / 2)) + "px";
    b.style.top = Math.min(innerHeight - b.offsetHeight - 8, r.bottom + gap) + "px";
  }
  document.addEventListener("selectionchange", placeNoteBtn);
  addEventListener("scroll", () => { if (!$("#selbar").hidden) placeNoteBtn(); }, { passive: true });
  document.addEventListener("scroll", (e) => { if (e.target && e.target.id === "chat" && !$("#selbar").hidden) placeNoteBtn(); }, { capture: true, passive: true });
  $(".reader-box", $("#reader")).addEventListener("scroll", () => { if (!$("#selbar").hidden) placeNoteBtn(); });
  $("#noteit").innerHTML = `${icon("notebook")} Note it`;
  $("#addtime").innerHTML = `${icon("log")} Timeline`;
  $("#selbar").addEventListener("pointerdown", (e) => e.preventDefault());
  $("#noteit").onclick = () => { if (noteSel) noteIt(noteSel.text, noteSel.src); getSelection().removeAllRanges(); $("#selbar").hidden = true; };
  $("#addtime").onclick = () => { if (noteSel) tlPrefill(noteSel.text, noteSel.src); getSelection().removeAllRanges(); $("#selbar").hidden = true; };

  // ---------- timeline: the notebook's second page ----------
  const TL_RE = /\b(\d{1,2})\s*[:.]\s*(\d{2})(?!\d)\s*(a\.?\s?m\b\.?|p\.?\s?m\b\.?)?|\b(midnight|noon)\b/i;
  let tlAp = "PM", tlSrc = "";
  function tlParse(text) {
    const m = String(text || "").match(TL_RE); if (!m) return null;
    if (m[4]) return { h: 12, m: 0, ap: /noon/i.test(m[4]) ? "PM" : "AM" };
    let h = +m[1], mi = +m[2], ap = m[3] ? (/^a/i.test(m[3]) ? "AM" : "PM") : null;
    if (mi > 59 || h > 23) return null;
    if (h > 12) { h -= 12; ap = "PM"; } else if (h === 0) { h = 12; ap = "AM"; }
    if (!ap) ap = h === 12 || h < 6 ? "AM" : "PM";   // these cases happen at night
    return { h, m: mi, ap };
  }
  // the case "day" runs noon to noon, so 11:50 PM sorts before 12:10 AM
  const tlMin = (e) => ((e.h % 12) + (e.ap === "PM" ? 12 : 0)) * 60 + e.m;
  const tlKey = (e) => (tlMin(e) - 720 + 1440) % 1440;
  const tlFmt = (e) => `${e.h}:${String(e.m).padStart(2, "0")}`;
  const gapFmt = (d) => d < 60 ? `${d} min` : `${Math.floor(d / 60)} h${d % 60 ? ` ${d % 60} min` : ""}`;
  function tlSetAp(ap) { tlAp = ap; document.querySelectorAll(".tl-ap button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ap === ap))); }
  function nbShow(pg) {
    $("#nbt-notes").setAttribute("aria-selected", String(pg === "notes")); $("#nbt-time").setAttribute("aria-selected", String(pg === "time"));
    nbText.hidden = pg !== "notes"; $("#nb-time").hidden = pg !== "time";
    if (pg === "time") renderTl();
  }
  function renderTl() {
    const L = (cur && cur.st.s.timeline) || [];
    $("#nb-n").textContent = L.length ? String(L.length) : "";
    const items = [...L].sort((a, b) => tlKey(a) - tlKey(b) || a.at - b.at);
    $("#tl-list").innerHTML = items.length ? items.map((e, k) => {
      const prev = items[k - 1], d = prev ? tlKey(e) - tlKey(prev) : -1;
      const gap = !prev ? "" : d === 0 ? `<li class="tl-gap same" aria-hidden="true">same time</li>` : `<li class="tl-gap" aria-hidden="true">${gapFmt(d)} later</li>`;
      return gap + `<li class="tl-ev"><time>${tlFmt(e)}<small>${e.ap}</small></time><div class="tl-body"><p>${esc(e.what)}</p>${e.src ? `<cite>${esc(e.src)}</cite>` : ""}</div><button type="button" class="tl-del" data-id="${e.id}" aria-label="Remove ${tlFmt(e)} ${e.ap}">${icon("x")}</button></li>`;
    }).join("") : `<li class="tl-empty">No events yet. Select a time in any file or interview and tap <b>Timeline</b>, or type one in above. Events sort themselves, and the gaps between them show how much time passed.</li>`;
  }
  function tlPrefill(text, src) {
    if (!cur) return;
    if (nbEl.hidden) openNotebook();
    nbShow("time");
    const t = tlParse(text), what = text.replace(/\s+/g, " ").trim().replace(/^[A-Z][A-Z .'-]{1,20}:\s*/, "");
    $("#tl-t").value = t ? tlFmt(t) : ""; if (t) tlSetAp(t.ap);
    $("#tl-what").value = what.length > 140 ? what.slice(0, 137) + "…" : what;
    tlSrc = src || ""; $("#tl-src").textContent = tlSrc ? `From: ${tlSrc}` : ""; $("#tl-src").hidden = !tlSrc;
    $("#tl-msg").textContent = t ? "Check the time and the note, then tap Add." : "No time in that text. Type the time, then tap Add.";
    $("#tl-msg").className = "tl-msg";
    if (!t) $("#tl-t").focus({ preventScroll: true });
    nbEl.classList.remove("got"); void nbEl.offsetWidth; nbEl.classList.add("got");
  }
  $("#nbt-notes").onclick = () => nbShow("notes");
  $("#nbt-time").onclick = () => nbShow("time");
  document.querySelectorAll(".tl-ap button").forEach((b) => (b.onclick = () => tlSetAp(b.dataset.ap)));
  $("#tl-t").addEventListener("input", (e) => { const t = tlParse(e.target.value.length === 4 && /^\d{4}$/.test(e.target.value) ? e.target.value.slice(0, 2) + ":" + e.target.value.slice(2) : e.target.value); if (t && /[ap]/i.test(e.target.value)) tlSetAp(t.ap); });
  $("#tl-add").onsubmit = (e) => {
    e.preventDefault();
    if (!cur) return;
    let raw = $("#tl-t").value.trim(); if (/^\d{3,4}$/.test(raw)) raw = raw.slice(0, -2) + ":" + raw.slice(-2);
    const t = tlParse(raw), msg = $("#tl-msg");
    if (!t) { msg.className = "tl-msg bad"; msg.textContent = "Type a time like 10:21."; $("#tl-t").focus(); return; }
    const h = +raw.split(/[:.]/)[0], ap = h > 12 || h === 0 ? t.ap : tlAp;
    const what = $("#tl-what").value.trim() || "(no note)";
    const L = (cur.st.s.timeline ||= []);
    if (L.length >= 200) { msg.className = "tl-msg bad"; msg.textContent = "The timeline is full. Remove a few events first."; return; }
    L.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), h: t.h, m: t.m, ap, what: what.slice(0, 140), src: tlSrc, at: Date.now() });
    cur.st.save();
    $("#tl-t").value = ""; $("#tl-what").value = ""; tlSrc = ""; $("#tl-src").hidden = true;
    msg.className = "tl-msg"; msg.textContent = `Added ${t.h}:${String(t.m).padStart(2, "0")} ${ap}.`;
    renderTl();
  };
  $("#tl-list").onclick = (e) => {
    const b = e.target.closest(".tl-del"); if (!b || !cur) return;
    cur.st.s.timeline = (cur.st.s.timeline || []).filter((x) => x.id !== b.dataset.id); cur.st.save(); renderTl();
  };

  $("#prev").onclick = () => { if (openIdx > 0) { openIdx--; showDoc(); } };
  $("#next").onclick = () => { if (openIdx < viewList.length - 1) { openIdx++; showDoc(); } };
  addEventListener("keydown", (e) => {
    if (!$("#zoom").hidden) {
      if (e.key === "Escape") closeZoom();
      else if (e.key === "+" || e.key === "=") zoomBy(1.6);
      else if (e.key === "-") zoomBy(1 / 1.6);
      return;
    }
    if (e.target.closest && e.target.closest("#notebook")) { if (e.key === "Escape") { closeNotebook(); const b = $("#docnb"); if (!$("#reader").hidden && b) b.focus(); } return; }
    if (!$("#sync").hidden) { if (e.key === "Escape") closeSync(); return; }
    if (!$("#picker").hidden) { if (e.key === "Escape") closePicker(); return; }
    if ($("#reader").hidden) return;
    if (e.key === "Escape") closeDoc();
    if (e.target.closest?.("textarea")) return; // arrows move the cursor, not the page
    if (e.key === "ArrowLeft") $("#prev").click();
    if (e.key === "ArrowRight") $("#next").click();
  });

  // ---------- settings menu: text size, install, reset ----------
  const menuBtn = $("#menu-btn"), menuEl = $("#menu");
  menuBtn.innerHTML = icon("more");
  function menuOpen(v) {
    menuEl.hidden = !v; menuBtn.setAttribute("aria-expanded", String(v));
    if (!v) return;
    const r = menuBtn.getBoundingClientRect();
    menuEl.classList.toggle("up", r.top > innerHeight / 2);
    installItem();
    const rs = $("#menu-reset"); rs.hidden = !cur;
    if (cur) rs.innerHTML = `${icon("reset")}<span class="mi-l">Reset this case</span>`;
    menuEl.querySelector(".mi:not([hidden])")?.focus({ preventScroll: true });
  }
  menuBtn.onclick = () => menuOpen(menuEl.hidden);
  document.addEventListener("pointerdown", (e) => { if (!menuEl.hidden && !e.target.closest(".audio")) menuOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menuEl.hidden) { menuOpen(false); menuBtn.focus(); } });
  $("#menu-reset").onclick = () => {
    menuOpen(false); if (!cur) return;
    const { c, st } = cur;
    const room = live ? " You'll also leave the live room, or your partner's progress would sync straight back. If you join them again, it will." : "";
    if (confirm(`Start "${c.title}" over? All progress for this case on this device will be wiped.${room}`)) { if (live) liveOff(true); localStorage.removeItem(st.K); cur = null; caseView(c.id, "briefing"); }
  };

  // ---------- tips: one line about each feature, the first time it shows up ----------
  // [key, what to look for on screen, what to say]. Seen tips are kept for every case, on this device.
  const TIPS = [
    ["board", "#board", "Pin files and suspects here, then connect them. A right connection explains itself, and your partner sees the same wall."],
    ["present", "#present", "Ask your questions first. Then present a file that contradicts an answer, and the lie breaks."],
    ["cop", ".cop-btn", "Pick an approach. The right tone gets something said off the record. Playing as two, try different ones."],
    ["tell", "#chat .tell", "Body language shows up here. Some of it means a lie, some is only nerves. With a partner, only the one watching sees it, so say it out loud."],
    ["compare", "#doccmp", "Compare puts a second file beside this one. Most clues are two papers that disagree."],
    ["show", "#docshow:not([hidden])", "Show sends this file to your partner's screen. You can also tap a line to point at it."],
    ["point", "#zoom-point:not([hidden])", "Tap Point, then the spot, to show your partner exactly where to look."],
    ["call", "#call-open", "A witness is calling. You each get one question, and what nobody asks, you never hear."],
    ["lab", "#lab-open", "Two lab tests per case, shared by both of you. Not every test is worth it, so agree before you send one."],
    ["night", "#night-open", "Put the night in order with the times from your files. It's optional, but it counts toward your shield."],
    ["theory", ".theory", "Name the suspect, then pick a file for motive, means and opportunity. Two must hold up to convict; all three makes it airtight."]
  ];
  const tipsSeen = () => JSON.parse(localStorage.getItem("dd:tips") || "{}");
  const tipsOn = () => localStorage.getItem("dd:tipsoff") !== "1";
  let tipNow = "", tipWait = 0;
  const onScreen = (el) => !!el && el.getClientRects().length > 0 && !el.closest("[hidden], [inert]");
  function checkTips() {
    const card = $("#tip");
    if (!tipsOn() || !cur) { card?.remove(); tipNow = ""; return; }
    const seen = tipsSeen();
    if (tipNow && onScreen($(TIPS.find(([k]) => k === tipNow)[1]))) return placeTip();
    const next = TIPS.find(([k, sel]) => !seen[k] && onScreen($(sel)));
    card?.remove(); tipNow = "";
    if (!next) return;
    tipNow = next[0];
    const el = document.createElement("div");
    el.id = "tip"; el.className = "tip"; el.setAttribute("role", "status");
    el.innerHTML = `<p><b>Tip</b> ${esc(next[2])}</p><div><button type="button" class="btn small gold" id="tip-ok">Got it</button><button type="button" class="link" id="tip-off">No more tips</button></div>`;
    document.body.append(el); placeTip();
    $("#tip-ok").onclick = () => { localStorage.setItem("dd:tips", JSON.stringify({ ...tipsSeen(), [tipNow]: 1 })); el.remove(); tipNow = ""; tipWatch(); setTimeout(checkTips, 600); };
    $("#tip-off").onclick = () => { localStorage.setItem("dd:tipsoff", "1"); el.remove(); tipNow = ""; tipWatch(); flash("Tips are off. Turn them back on from the menu."); };
  }
  // just above whatever bar sits along the bottom of the screen
  function placeTip() {
    const card = $("#tip"); if (!card) return;
    let bottom = 12;
    for (const sel of ["#reader:not([hidden]) .reader-nav", ".zoom:not([hidden]) .zoom-bar", ".tabs"]) {
      const b = $(sel); if (!onScreen(b)) continue;
      const r = b.getBoundingClientRect();
      if (r.bottom > innerHeight - 4 || sel !== ".tabs") bottom = Math.max(bottom, innerHeight - r.top + 10);
    }
    card.style.bottom = bottom + "px";
    card.classList.toggle("top", !!$("#accuse, #extra")); // a full-screen panel: its buttons are at the bottom
  }
  // watching the page costs a little on every change, so it stops once every tip is seen or tips are off
  const tipObs = new MutationObserver(() => { clearTimeout(tipWait); tipWait = setTimeout(checkTips, 700); });
  const tipWatch = () => {
    const seen = tipsSeen(), more = tipsOn() && TIPS.some(([k]) => !seen[k]);
    if (more) tipObs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] }); else tipObs.disconnect();
  };
  tipWatch();
  const tipsBtn = $("#menu-tips");
  const tipsLabel = () => { if (tipsBtn) tipsBtn.innerHTML = `<span class="mi-ico" aria-hidden="true">?</span><span class="mi-l">Tips</span><b class="mi-s">${tipsOn() ? "On" : "Off"}</b>`; };
  if (tipsBtn) tipsBtn.onclick = () => {
    if (tipsOn()) localStorage.setItem("dd:tipsoff", "1");
    else { localStorage.removeItem("dd:tipsoff"); localStorage.removeItem("dd:tips"); flash("Tips are on. You'll see each one again."); }
    tipsLabel(); tipWatch(); checkTips();
  };
  tipsLabel();

  // ---------- keeping saves safe ----------
  // Progress lives only in this browser. Once a player has solved something, ask the browser to keep it for good
  // (Safari can otherwise clear a site's storage after a week without a visit), and offer a save code they can copy
  // somewhere safe and paste back here or on another device.
  let keepAsked = false;
  function keepSaves() {
    if (keepAsked || !navigator.storage?.persist) return;
    keepAsked = true;
    navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});
  }
  const SAVE_TAG = "DD1.", SAVE_PLAIN = "DD0.";
  const toB64 = (u) => { let t = ""; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(t); };
  const zip = async (bytes, how) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(how)).arrayBuffer());
  function savedCases() {
    const out = {};
    cases.forEach((c) => { const v = localStorage.getItem("dd:" + c.id); if (v && v !== "{}") out[c.id] = v; });
    return out;
  }
  async function makeSaveCode() {
    const bytes = new TextEncoder().encode(JSON.stringify(savedCases()));
    if (typeof CompressionStream === "function") return SAVE_TAG + toB64(await zip(bytes, new CompressionStream("gzip")));
    return SAVE_PLAIN + toB64(bytes);
  }
  async function readSaveCode(code) {
    code = String(code || "").replace(/\s+/g, "");
    const tag = code.slice(0, 4), bytes = b64d(code.slice(4));
    if (tag === SAVE_PLAIN) return JSON.parse(new TextDecoder().decode(bytes));
    if (tag === SAVE_TAG && typeof DecompressionStream === "function") return JSON.parse(new TextDecoder().decode(await zip(bytes, new DecompressionStream("gzip"))));
    throw new Error("not a save code");
  }
  const saveBtn = $("#menu-save"), loadBtn = $("#menu-load"); // a cached older page may not have them yet
  if (saveBtn) {
    saveBtn.innerHTML = `<span class="mi-ico" aria-hidden="true">⇪</span><span class="mi-l">Copy save code</span>`;
    saveBtn.onclick = async () => {
      menuOpen(false);
      const n = Object.keys(savedCases()).length;
      if (!n) { flash("Nothing to save yet. Open a case first."); return; }
      const code = await makeSaveCode();
      try { await navigator.clipboard.writeText(code); flash(`Save code copied (${plural(n, "case")}). Paste it in your notes or send it to yourself.`); }
      catch { prompt("Copy this save code and keep it somewhere safe:", code); }
    };
  }
  if (loadBtn) {
    loadBtn.innerHTML = `<span class="mi-ico" aria-hidden="true">⇩</span><span class="mi-l">Restore save code</span>`;
    loadBtn.onclick = async () => {
      menuOpen(false);
      const code = prompt("Paste your save code:");
      if (!code) return;
      let data;
      try { data = await readSaveCode(code); } catch { flash("That doesn't look like a Detective Duo save code."); return; }
      const solved = (v) => { try { const k = JSON.parse(v).keys || []; let n = 0; while (k[n]) n++; return n; } catch { return -1; } };
      // never go backwards: a case keeps whichever copy has more of it solved
      let took = 0;
      cases.forEach((c) => {
        const v = data && typeof data[c.id] === "string" ? data[c.id] : null, K = "dd:" + c.id;
        if (v === null || solved(v) < 0) return;
        const here = localStorage.getItem(K);
        const a = solved(v), b = here ? solved(here) : -1;
        if (v !== here && (a > b || (a === b && v.length > here.length))) { localStorage.setItem(K, v); took++; } // a tie goes to the fuller save
      });
      if (!took) { flash("Nothing to restore: this device is already as far along."); return; }
      // reload so nothing still holding the old progress (an open dialog, a live sync) can save over it
      keepSaves(); sessionStorage.setItem("dd:flash", `Restored ${plural(took, "case")} from your save code.`); location.reload();
    };
  }
  const restoredMsg = sessionStorage.getItem("dd:flash");
  if (restoredMsg) { sessionStorage.removeItem("dd:flash"); setTimeout(() => flash(restoredMsg), 600); }

  // ---------- text size: every size in the stylesheet is in rem, so one number on <html> scales them all ----------
  const SIZES = [["Normal", 1], ["Large", 1.125], ["Larger", 1.25]];
  let textSize = Math.max(0, SIZES.findIndex(([n]) => n === localStorage.getItem("dd:text")));
  const textScale = () => SIZES[textSize][1];
  const textBtn = $("#menu-text"); // a cached older page may not have it yet
  function applyText() {
    document.documentElement.style.fontSize = textScale() * 100 + "%";
    if (textBtn) textBtn.innerHTML = `<span class="mi-ico" aria-hidden="true">Aa</span><span class="mi-l">Text size</span><b class="mi-s">${SIZES[textSize][0]}</b>`;
  }
  if (textBtn) textBtn.onclick = () => {
    textSize = (textSize + 1) % SIZES.length; localStorage.setItem("dd:text", SIZES[textSize][0]); applyText();
    if (cur && location.hash.endsWith("/board")) route(true); // pins and their spacing depend on it
  };
  applyText();

  // ---------- install as an app + offline ----------
  // Chrome/Edge/Android hand us an install prompt; iPhone and iPad install from the Share sheet instead.
  let installEvt = null;
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; installItem(); liveHome(); });
  addEventListener("appinstalled", () => { installEvt = null; installItem(); liveHome(); flash("Installed. Detective Duo is on your home screen."); });
  const canInstall = () => !standalone() && (!!installEvt || isIOS());
  function installItem() {
    const it = $("#menu-install"); if (!it) return;
    it.hidden = !canInstall();
    it.innerHTML = `${icon("briefing")}<span class="mi-l">Install the app</span>`;
  }
  async function installApp() {
    if (installEvt) { const e = installEvt; installEvt = null; e.prompt(); const r = await e.userChoice.catch(() => null); if (r?.outcome !== "accepted") installEvt = null; installItem(); liveHome(); return; }
    if (isIOS()) flash("Tap the Share button, then “Add to Home Screen”.");
  }
  $("#menu-install").onclick = () => { menuOpen(false); installApp(); };
  if ("serviceWorker" in navigator && location.protocol !== "file:") addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch((e) => console.warn("offline:", e)));

  // ---------- router ----------
  function route(keepScroll) {
    const [, id, tab, sub] = location.hash.split("/");
    liveResume();
    if (id === "live") { history.replaceState(null, "", "#/"); home(); openSync(); if (tab) liveJoinUI(tab); return; }
    if (!id) return home();
    caseView(id, tab, sub, keepScroll === true);
  }
  addEventListener("hashchange", () => {
    if (!$("#zoom").hidden) closeZoom();
    menuOpen(false);
    $("#selbar").hidden = true; closeAccuse();
    if (!$("#notebook").hidden && (!cur || location.hash.split("/")[1] !== cur.c.id)) closeNotebook();
    if (!$("#reader").hidden) { $("#reader").hidden = true; document.body.classList.remove("noscroll"); modalClose(); }
    if (!$("#picker").hidden) closePicker();
    const m = document.getElementById("mode"); if (m) { m._off?.(); m.remove(); }
    route();
  });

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
