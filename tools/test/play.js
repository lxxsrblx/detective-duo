// Runs inside the game (added to the page by tools/test.mjs) and writes its report into the document.
// stands in for the live database: a tree in memory, with listeners
(() => {
  const root = { ".info": { connected: true } }, watchers = [];
  const at = (p) => p.split("/").filter(Boolean).reduce((n, k) => n?.[k], root);
  const put = (p, v) => {
    const keys = p.split("/").filter(Boolean), last = keys.pop();
    let n = root; for (const k of keys) n = n[k] ||= {};
    if (v === null || v === undefined) delete n[last]; else n[last] = JSON.parse(JSON.stringify(v));
    queueMicrotask(() => watchers.forEach((w) => w.fire()));
  };
  const snap = (p) => { const v = at(p); return { exists: () => v !== undefined, val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))) }; };
  const D = {
    ref: (db, p) => ({ p }), get: async (r) => snap(r.p), set: async (r, v) => put(r.p, v), remove: async (r) => put(r.p, null),
    update: async (r, o) => { for (const [k, v] of Object.entries(o)) put(`${r.p}/${k}`, v); },
    onValue: (r, cb) => { let last; const w = { fire: () => { const s = snap(r.p), j = JSON.stringify(s.val()); if (j !== last) { last = j; cb(s); } } }; watchers.push(w); queueMicrotask(w.fire); return () => watchers.splice(watchers.indexOf(w), 1); },
    onDisconnect: () => ({ remove: () => {}, cancel: () => {} }), serverTimestamp: () => Date.now(),
  };
  window.TEST_DB = { db: {}, uid: "me", D };
  window.TEST_PARTNER = (code, fields) => { for (const [k, v] of Object.entries(fields)) put(`rooms/${code}/players/them/${k}`, v); };
  window.TEST_READ = (p) => snap(p).val();
  window.TEST_PUT = put;
})();

(async () => {
  const out = [], ok = (n, v) => out.push((v ? "ok   " : "FAIL ") + n);
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
  // generous: headless time runs ahead of the real key derivation behind an answer
  const until = async (f) => { for (let t = 0; t < 3e6; t += 100) { if (f()) return true; await wait(100); } return false; };
  const go = async (path) => { location.hash = `#/test-case/${path}`; await wait(500); };
  const KEY = "dd:test-case", saved = () => JSON.parse(localStorage.getItem(KEY));
  try {
    await until(() => $(".casehead"));

    await go("evidence"); const here = location.hash, file = () => $$("#files .file:not(.locked)")[0];
    ok("a new game marks every file you hold as unread, before you open any", $$("#files .file:not(.locked)").every((f) => f.querySelector(".new")?.getClientRects().length));
    file().click(); await wait();
    ok("a file opens", !$("#reader").hidden);
    history.back(); await wait(600);
    ok("Back closes it and stays on the page", $("#reader").hidden && location.hash === here);
    file().click(); await wait(); $(".reader-x").click(); await wait(600);
    ok("the close button does too", $("#reader").hidden && location.hash === here);
    $("#files .file.photo").click(); await wait(); $("#reader-doc .zoomin").click(); await wait();
    ok("a photo zooms", !$("#zoom").hidden);
    await wait(900); ok("a tip explains a feature the first time it shows", /Compare puts a second file/.test($("#tip")?.textContent || ""));
    $("#tip-ok").click(); await wait(900);
    ok("and doesn't come back once it's understood", !/Compare puts/.test($("#tip")?.textContent || "") && JSON.parse(localStorage.getItem("dd:tips")).compare === 1);
    history.back(); await wait(600); ok("Back closes the zoom first", $("#zoom").hidden && !$("#reader").hidden);
    ok("pointing at a photo needs a partner", $("#zoom-point").hidden);
    $("#doccmp").click(); await wait();
    ok("compare offers every other file", !$("#picker").hidden && !$('#picker-list [data-t="Photo: The Hall"]'));
    $('#picker-list [data-t="First Report"]').click(); await wait();
    ok("and puts it beside the open one", /First Report/.test($(".cmp")?.textContent || "") && /Photo: The Hall/.test($("#reader-doc > article h3").textContent) && $("#reader").classList.contains("split"));
    $(".cmp-swap").click(); await wait();
    ok("swap reads the other one in full", /First Report/.test($("#reader-doc > article h3").textContent) && /Photo: The Hall/.test($(".cmp").textContent));
    $(".cmp-x").click(); await wait();
    ok("and it closes", !$(".cmp") && !$("#reader").classList.contains("split"));
    history.back(); await wait(600); ok("then the file", $("#reader").hidden && location.hash === here);

    await go("board");
    const pins = () => $$("#board .pin"), pin = (r) => pins().find((e) => e.dataset.pin === r);
    const tray = (r) => $$(".trayitem").find((b) => b.dataset.ref === r).click();
    const overlaps = () => { const a = pins().map((e) => e.getBoundingClientRect()); return a.reduce((n, p, i) => n + a.slice(i + 1).filter((q) => p.left < q.right - 6 && q.left < p.right - 6 && p.top < q.bottom - 6 && q.top < p.bottom - 6).length, 0); };
    const inside = () => { const b = $("#board").getBoundingClientRect(); return pins().every((e) => { const p = e.getBoundingClientRect(); return p.left >= b.left - 3 && p.right <= b.right + 3 && p.top >= b.top - 14 && p.bottom <= b.bottom + 3; }); };
    ok("a phone gets the short instructions", innerWidth > 620 || ($("#pane .meta .l-short").offsetParent && !$("#pane .meta .l-long").offsetParent));
    const size = () => parseFloat(getComputedStyle(document.body).fontSize), normal = size();
    $("#menu-btn").click(); $("#menu-text").click(); $("#menu-text").click(); await wait();
    ok("text size can be made larger, and is remembered", size() > normal * 1.2 && localStorage.getItem("dd:text") === "Larger");
    ok("nothing spills sideways at the largest size", document.documentElement.scrollWidth <= innerWidth);
    $$(".trayitem").forEach((b) => b.click());
    ok("everything pins without overlapping", pins().length === $$(".trayitem").length && !overlaps() && inside());
    const where = () => JSON.stringify(pins().filter((e) => e.dataset.pin !== "d:Second Report").map((e) => [e.dataset.pin, e.style.left, e.style.top]).sort());
    const before = where();
    tray("d:Second Report");
    ok("tapping a pinned file again takes it down, and nothing else moves", !pin("d:Second Report") && where() === before);
    tray("d:Second Report");
    ok("it goes back into free space", pin("d:Second Report") && !overlaps());
    $("#tidy").click(); await wait();
    ok("tidy up leaves no overlaps", !overlaps() && inside());
    const enter = (r) => pin(r).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    enter("d:First Report"); enter("s:Basil Butler"); await wait();
    ok("a real connection draws a string", $$("#strings path.str").length === 1 && $$("#found li").length === 1);

    await go("talk/0"); $(".qbtn").click(); await wait(1200);
    $("#present").click(); await wait(); $("#picker-list .file").click(); await wait(1200);
    const lines = $$("#chat > *").length;
    ok("a question and an exhibit land in the transcript", lines >= 4);

    // a typed answer with a phone's curly apostrophe must not break progress codes
    const s0 = saved(); s0.typed = { 9: "O’Brien é" }; localStorage.setItem(KEY, JSON.stringify(s0));
    location.hash = "#/"; await wait(500); await go("objectives");
    $('.obj[data-i="0"] input').value = "alpha"; $('.obj[data-i="0"] form').requestSubmit();
    ok("the right answer unlocks the next stage", await until(() => (saved().keys || []).length === 1));
    await wait(600);
    $("#share").click(); await wait(); const code = $("#sync-out").value;
    ok("a progress code is made", code.startsWith("DD1."));
    $("[data-sclose]").click(); localStorage.removeItem(KEY);
    location.hash = "#/"; await wait(500);
    localStorage.setItem(KEY, JSON.stringify({ modeSet: true, briefed: true }));
    await go("briefing"); $("#share").click(); await wait(); $("#sync-in").value = code; $("#sync-merge").click();
    ok("the partner's phone catches up", await until(() => (saved().keys || []).length === 1 && (saved().board?.links || []).length === 1));
    await wait(600); await go("talk/0");
    ok("with the same transcript", $$("#chat > *").length === lines);
    // ---- put what one suspect said to another
    await go("talk/1"); $('.qbtn[data-id="kitchen"]').click(); await wait(1500);
    await go("talk/0"); if ($('.qbtn[data-id="where"]')) { $('.qbtn[data-id="where"]').click(); await wait(1500); }
    const qb = $$(".quote-btn").find((b) => b.dataset.k === "0:where");
    ok("a suspect's answer can be put to someone else", !!qb);
    qb.click(); await wait();
    ok("you choose who hears it", $$("#extra .qto-b").length === 1);
    $("#extra .qto-b").click(); await wait(900);
    ok("their own words, put to another, can break a lie", /talk\/1$/.test(location.hash) && /told us: "Polishing\."/.test($("#chat").textContent) && /pantry with me/.test($("#chat").textContent) && /I stepped out once/.test($("#chat .crack")?.textContent || ""));
    $$(".quote-btn").find((b) => b.dataset.k === "1:kitchen!").click(); await wait(); $("#extra .qto-b").click(); await wait(900);
    ok("a broken lie can be quoted too, and a quote nobody wrote a reaction for gets a brush-off", /told us: "I stepped out once\."/.test($("#chat").textContent) && /(their story|would say that|other people tell|how they'd know)/.test($("#chat").textContent));

    await go("objectives"); $(".acc-open").click(); await wait();
    const pick = (k) => $(`.acc-sus[data-k="${k}"]`).click();
    const put = (slot, name) => { const x = $(`.theory select[data-slot="${slot}"]`); x.value = [...x.options].find((o) => o.textContent.startsWith(name)).value; x.dispatchEvent(new Event("change")); };
    const theory = (m, e, o) => { put("motive", m); put("means", e); put("opportunity", o); };
    const accuse = async () => { $(".acc-go").click(); await until(() => /won't hold|evidence holds/.test($(".acc-msg")?.textContent || "")); return $(".acc-msg").textContent; };
    // ---- the crime lab, open once the first objective is solved
    $(".acc-x").click(); await go("evidence");
    ok("the lab opens after the first objective", /2 requests left/.test($("#lab-open")?.textContent || ""));
    $("#lab-open").click(); await wait();
    ok("it lists what can be tested", $$("#extra .lab li").length === 4);
    $('[data-lab="hall"]').click(); await wait(50); ok("sending asks to be sure", /uses 1 of 2/.test($('[data-lab="hall"]').textContent));
    $('[data-lab="hall"]').click(); $('[data-lab="one"]').click(); $('[data-lab="one"]').click(); await wait(100);
    ok("two requests, then none", !$("[data-lab]") && /In the lab/.test($("#extra .lab").textContent) && !/butler's glove/.test($("#extra .lab").textContent));
    await wait(2200);
    ok("and the reports come back", /butler's glove/.test($("#extra .lab").textContent) && /Ordinary ink/.test($("#extra .lab").textContent));
    $("#extra .acc-x").click(); await go("objectives"); $(".acc-open").click(); await wait();
    // ---- the phone call and the night, before accusing
    $(".acc-x").click(); await wait();
    ok("the phone rings after the first objective", /Wanda Witness/.test($("#call-open")?.textContent || ""));
    $("#call-open").click(); await wait();
    $('[data-q="a"]').click(); await wait();
    if ($('[data-q="b"]')) { $('[data-q="b"]').click(); await wait(); }
    ok("a solo player gets two questions, then the line is dead", /A thud/.test($(".call-lines").textContent) && /Nobody\./.test($(".call-lines").textContent) && !$("[data-q]") && !/Late/.test($(".call-lines").textContent));
    $("#extra .acc-x").click(); await go("objectives");
    $("#night-open").click(); await wait();
    const texts = () => $$(".night li > span:first-of-type").map((x) => x.textContent), want = ["First thing", "Second thing", "Third thing", "Fourth thing"];
    ok("the night starts shuffled, without times", texts().join() !== want.join() && !$(".night time"));
    $("#night-check").click(); await wait(); ok("a wrong order says how many fit", /of 4 are in the right place/.test($("#extra .acc-msg").textContent));
    for (let to = 0; to < 4; to++) while (texts().indexOf(want[to]) > to) { $(`[data-m="${texts().indexOf(want[to])}"][data-d="-1"]`).click(); await wait(60); }
    $("#night-check").click(); await wait(); ok("the right order shows the times", $$(".night time").length === 4);
    $("#extra .acc-x").click(); await go("objectives"); $(".acc-open").click(); await wait();
    pick(0); ok("a suspect without a theory can't be accused", $(".acc-go").disabled && !$(".typeit") && $$(".theory select").length === 3);
    theory("First Report", "Confession", "First Report"); const wrongFile = await accuse();
    ok("one part of three isn't enough", /won't hold/.test(wrongFile));
    ok("the board stays filled in", $('.theory select[data-slot="means"]').value !== "");
    pick(1); theory("Second Report", "Confession", "Photo: The Hall"); const wrongName = await accuse();
    ok("the wrong suspect gets the same answer", wrongName === wrongFile && !$(".acc-sus.wrong"));
    pick(0); theory("First Report", "Confession", "Photo: The Hall");
    if (innerWidth > 620) ok("two parts convict, narrowly", /narrowly/.test(await accuse()));
    else {
      // ---- live: a partner in the room (phone width takes this road, desktop the solo one) ----
      $(".acc-x").click(); await wait(); await go("briefing");
      $("#share").click(); await wait(); $("#live-start").click(); await wait(900);
      const room = JSON.parse(localStorage.getItem("dd:live")).code;
      $("[data-sclose]").click();
      TEST_PARTNER(room, { role: "B", c: "test-case", s: "board" }); await wait();
      ok("the partner's screen is shown", /Detective B is at the board/.test($("#whereis")?.textContent || ""));
      await go("talk/1"); TEST_PARTNER(room, { s: "talk:1" }); await wait();
      ok("two in one interview says so", /in the room with you/.test($("#whereis")?.textContent || ""));
      const n = $$("#chat > *").length;
      TEST_PARTNER(room, { say: { c: "test-case", si: 0, q: "~call", n: 4 } }); await wait(900);
      ok("when my partner picks up the phone, I'm on the call too", /Wanda Witness/.test($("#extra")?.textContent || ""));
      $("#extra .acc-x").click(); await wait();
      await go("talk/0");
      ok("a suspect can be approached two ways", $$(".cop-btn").length === 2);
      $('.cop-btn[data-tone="hard"]').click(); await wait(1400);
      ok("the wrong tone gets a reaction and nothing more", /How rude/.test($("#chat").textContent) && !/Between us/.test($("#chat").textContent) && !$(".cop-btn"));
      TEST_PARTNER(room, { s: "talk:0", say: { c: "test-case", si: 0, q: "~soft", n: 5 } }); await wait(1600);
      ok("my partner's other tone gets it off the record", /Between us/.test($(".offrec")?.textContent || "") && /DET B/.test($("#chat").textContent));
      TEST_PARTNER(room, { s: "talk:0", say: { c: "test-case", si: 0, d: "0-0", k: 0, n: 6 } }); await wait(1600);
      ok("a suspect answers to the very file shown", /That report again/.test($("#chat").textContent));
      await go("talk/1");
      ok("a suspect without it has no buttons", !$(".cop-btn"));
      TEST_PARTNER(room, { s: "talk:1" }); await wait();
      TEST_PARTNER(room, { say: { c: "test-case", si: 1, q: "saw", n: 1 } }); await wait(200);
      ok("their question appears while the suspect is still answering", /DET B/.test($("#chat").textContent) && $("#chat .typing") && !/Soup/.test($("#chat").textContent));
      await wait(1400);
      ok("then the answer", /Soup/.test($("#chat").textContent) && !$("#chat .typing") && $$("#chat > *").length > n);
      ok("and I get the tell, because they asked", $$("#chat .tell").some((t) => /Only you noticed/.test(t.textContent) && /drops the ladle/.test(t.textContent)) && $(".watch"));
      $(".qbtn")?.click(); await wait(200);
      // ---- a spot in a photo, and a file put beside mine
      await go("evidence");
      TEST_PARTNER(room, { point: { c: "test-case", d: "0-2", t: "Photo: The Hall", b: -(1 + 0 * 1e6 + 500 * 1000 + 250), n: Date.now() } }); await wait(900);
      ok("a partner can point at a spot in a photo", /a spot in a photo/.test($("#showcard")?.textContent || ""));
      $("#sc-go").click(); await wait(900);
      ok("it opens zoomed, with the spot marked", $("#reader-doc .spot") && !$("#zoom").hidden && !$("#zoom-mark").hidden && /Det\. B/.test($("#zoom-mark").dataset.by));
      ok("and I can point back", !$("#zoom-point").hidden);
      $("#zoom-x").click(); await wait(); $(".reader-x").click(); await wait(600);
      $("#files .file:not(.locked)").click(); await wait();
      const mineOpen = $("#reader-doc > article h3").textContent, other = ["First Report", "Second Report"].find((t) => t !== mineOpen);
      TEST_PARTNER(room, { show: { c: "test-case", d: other === "First Report" ? "0-0" : "0-1", t: other, n: Date.now() } }); await wait(900);
      ok("a file shown while mine is open can go beside it", /beside mine/.test($("#sc-go")?.textContent || ""));
      $("#sc-go").click(); await wait();
      ok("and does", $(".cmp") && new RegExp(other).test($(".cmp").textContent) && $("#reader-doc > article h3").textContent === mineOpen);
      $(".reader-x").click(); await wait(600);
      // ---- the shared wall
      await go("board"); await wait(600);
      const mine = () => JSON.parse(atob(TEST_READ(`rooms/${room}/p/test-case/me/code`).slice(4).replace(/-/g, "+").replace(/_/g, "/")));
      const partnerSends = async (extra) => { TEST_PUT(`rooms/${room}/p/test-case/them`, { who: "B", code: "DD1." + btoa(JSON.stringify({ v: 1, c: "test-case", o: [], ...extra })) }); await wait(900); };
      const pinned = (r) => $$("#board .pin").find((e) => e.dataset.pin === r), soon = Date.now() + 5000;
      TEST_PARTNER(room, { drag: { c: "test-case", r: "d:Second Report", x: 0.2, v: 5, n: 7 } }); await wait();
      ok("their drag moves my pin, with their name on it", pinned("d:Second Report")?.classList.contains("theirs") && parseFloat(pinned("d:Second Report").style.top) > 600);
      await partnerSends({ w: [["d:Second Report", soon, 0]] });
      ok("a pin they take down comes down here", !pinned("d:Second Report"));
      await partnerSends({ w: [["d:Second Report", soon + 1, 1, 0.5, 2]] });
      ok("and one they put up goes up, where they put it", pinned("d:Second Report") && Math.abs(parseFloat(pinned("d:Second Report").style.top) - 2 * 136 * 1.25) < 40); // rows are a quarter taller at the largest text size
      $$(".trayitem").find((b) => b.dataset.ref === "d:First Report").click(); await wait(900);
      ok("my changes to the wall are sent", mine().w.some((w) => w[0] === "d:First Report" && w[2] === 0));
      // a tampered code must not reach the browser's own objects
      await partnerSends({ n: [["__proto__", "A", soon, "x"], ["constructor", "B", soon, "x"]], w: [["__proto__", soon, 1, 0.5, 1]], q: ["__proto__:x", "length:x"], m: [["__proto__", "0-0", 0]] });
      ok("a tampered code can't touch built-in objects", ({}).A === undefined && ({}).B === undefined && ({}).x === undefined && Object.B === undefined);
      // ---- sticky notes
      await go("evidence"); $$("#files .file:not(.locked)")[0].click(); await wait();
      const doc = $("#reader-doc h3").textContent;
      $(".sticky-add").click(); $(".sticky textarea").value = "Check the time"; $(".sticky textarea").dispatchEvent(new Event("input"));
      await wait(1400);
      ok("a note is sent while its file is still open", mine().n.some((n) => n[3] === "Check the time"));
      const openId = mine().n[0][0], box = $(".sticky textarea");
      await partnerSends({ n: [[openId, "B", soon - 10, "Typing"]] });
      ok("their note appears while I'm typing mine, and my box stays put", /Typing/.test($(".sticky.theirs")?.textContent || "") && $(".sticky textarea") === box && document.activeElement === box);
      $(".reader-x").click(); await wait(900);
      ok("a note stuck on a file is sent", mine().n.some((n) => n[3] === "Check the time"));
      ok("and shows in the evidence list", /Check the time/.test($("#files").textContent));
      const id = mine().n[0][0];
      await partnerSends({ n: [[id, "B", soon, "Look at line two"]] });
      ok("their note arrives in the list", /Detective B: Look at line two/.test($("#files").textContent));
      $$("#files .file").find((f) => f.dataset.id === id).click(); await wait();
      if (!$("#reader").hidden) { ok("and on the file itself (" + doc.length + ")", /Look at line two/.test($(".sticky.theirs")?.textContent || "")); $(".reader-x").click(); await wait(600); }
      TEST_PARTNER(room, { s: "objectives" });
      await go("objectives"); $(".acc-open").click(); await wait();
      const sign = (k) => { $(`.acc-sus[data-k="${k}"]`).click(); $(".acc-go").click(); };
      const partnerBoard = async (m, e, o, t) => { TEST_PUT(`rooms/${room}/p/test-case/them`, { who: "B", code: "DD1." + btoa(JSON.stringify({ v: 1, c: "test-case", o: [], th: [["motive", m, t], ["means", e, t], ["opportunity", o, t], ["__proto__", "0-0", t]] })) }); await wait(900); };
      const idOf = (name) => [...$(".theory select").options].find((o) => o.textContent.startsWith(name)).value;
      const ids = [idOf("Second Report"), idOf("Confession"), idOf("Photo: The Hall")];
      await partnerBoard(...ids, Date.now() + 5000);
      ok("their theory board shows up on mine", $$(".theory select").map((x) => x.value).join() === ids.join() && ({}).motive === undefined);
      ok("with a partner, the warrant needs signing", $(".acc-go").textContent === "Sign the warrant");
      sign(0); await wait();
      ok("my signature waits for theirs", /Waiting for Detective B/.test($(".acc-msg").textContent) && !$(".warrant").textContent);
      TEST_PARTNER(room, { sign: { c: "test-case", k: 1, d: ids.join(), n: 10 } }); await wait();
      ok("different names are revealed as not agreed", /Not agreed/.test($(".warrant").textContent) && /Connie Cook/.test($(".warrant").textContent) && !$(".closed-box"));
      $(".acc-x").click(); await wait();
      ok("waiting can be called off", !$("#accuse") && !TEST_READ(`rooms/${room}/players/me/sign`));
      $(".acc-open").click(); await wait();
      sign(0); await wait();
      ok("their old signature isn't reused", /Waiting for/.test($(".acc-msg").textContent));
      await partnerBoard(ids[0], ids[1], "", Date.now() + 10000);
      ok("a change to the board withdraws my signature", /board changed/.test($(".acc-msg").textContent) && !TEST_READ(`rooms/${room}/players/me/sign`));
      await partnerBoard(...ids, Date.now() + 15000); sign(0); await wait();
      TEST_PARTNER(room, { sign: { c: "test-case", k: 0, d: ids.join(), n: 11 } });
      TEST_PUT(`rooms/${room}/p/test-case/them`, { who: "B", code: "DD1." + btoa(JSON.stringify({ v: 1, c: "test-case", o: [], e: [["x1:saw", Date.now() - 6e4, "B"], ["__proto__", 1, "A"]] })) }); await wait(900);
      ok("two matching signatures close the case", await until(() => /airtight/.test($(".acc-msg")?.textContent || "")));
    }
    ok("and the case closes", await until(() => $(".closed-box") && !$("#accuse")));
    await go("talk/0");
    if (/A second go/.test($(".cop")?.textContent || "")) { $('.cop-btn[data-tone="hard"]').click(); await wait(1500); }
    else if ($(".cop-btn")) { $('.cop-btn[data-tone="soft"]').click(); await wait(1500); $('.cop-btn[data-tone="hard"]').click(); await wait(1500); }
    ok("once the case moves on there's a second round, with its own answers", /Very well, sharply then/.test($("#chat").textContent) && /count the spoons/.test($("#chat").textContent) && !$(".cop-btn"));
    await go("briefing");
    await wait(600);
    const result = $(".result-text")?.textContent || "";
    ok("the result card counts the wrong accusations", /2 wrong accusations/.test(result) && /no hints/.test(result));
    ok("and says how strong the case was", innerWidth > 620 ? /narrow conviction/.test(result) : /airtight case/.test(result));
    ok("a closed case earns a shield, with what it cost", /shield/.test($(".grade").textContent) && /2 wrong accusations−20/.test($(".grade").textContent) && /shield/.test(result));
    location.hash = "#/"; await wait(600);
    ok("the archive shows the shield and the rank", $(".folder .shield") && /points/.test($(".career")?.textContent || ""));
    await go("briefing");
    ok("and gives nothing away", !/Basil|Butler|Confession|alpha/i.test(result));
    let shared; Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => { shared = d; } });
    $("#share-result").click(); await wait();
    const how = $(".howwe")?.textContent || "";
    $("#see-how").click(); await wait(); $("#scene-next").click(); await wait();
    ok("the replay shows what you used and what you missed", $(".clue.got") && $(".clue.missed") && /1 of 2/.test($("#extra .acc-msg").textContent));
    $("#extra .acc-x").click(); await wait();
    ok("closing shows how it went", /How (you|we) did/.test(how) && /Case closed/.test(how) && /solved objective 1/.test(how) && how.indexOf("file was opened") < how.indexOf("solved objective"));
    if (innerWidth <= 620) ok("with what your partner did in it", /Det\. B broke/.test(how));
    ok("the memo is dated in the story’s year", /2024/.test($(".memo-meta")?.textContent || ""));
    ok("sharing sends the card and a link to the case", shared?.text === result && shared.url.endsWith("#/test-case"));
  } catch (e) { out.push("FAIL stopped: " + e.stack); }
  ok("no script errors " + window.errors.join(" | "), !window.errors.length);
  const report = document.createElement("pre"); report.id = "report"; report.textContent = out.join("\n") + "\nEND";
  document.body.replaceChildren(report);
})();
