// Runs inside the game (added to the page by tools/test.mjs) and writes its report into the document.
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
    file().click(); await wait();
    ok("a file opens", !$("#reader").hidden);
    history.back(); await wait(600);
    ok("Back closes it and stays on the page", $("#reader").hidden && location.hash === here);
    file().click(); await wait(); $(".reader-x").click(); await wait(600);
    ok("the close button does too", $("#reader").hidden && location.hash === here);
    $("#files .file.photo").click(); await wait(); $("#reader-doc .zoomin").click(); await wait();
    ok("a photo zooms", !$("#zoom").hidden);
    history.back(); await wait(600); ok("Back closes the zoom first", $("#zoom").hidden && !$("#reader").hidden);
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

    await go("objectives"); $(".acc-open").click(); await wait();
    const sel = $(".acc-proof select"), pick = (k) => $(`.acc-sus[data-k="${k}"]`).click();
    const choose = (name) => { sel.value = [...sel.options].find((o) => o.textContent === name).value; sel.dispatchEvent(new Event("change")); };
    const accuse = async () => { $(".acc-go").click(); await until(() => /won't hold|evidence holds/.test($(".acc-msg")?.textContent || "")); return $(".acc-msg").textContent; };
    pick(0); ok("a suspect without proof can't be accused", $(".acc-go").disabled && !$(".typeit"));
    choose("First Report"); const wrongFile = await accuse();
    ok("the wrong file is rejected", /won't hold/.test(wrongFile));
    pick(1); choose("Confession"); const wrongName = await accuse();
    ok("the wrong suspect gets the same answer", wrongName === wrongFile && !$(".acc-sus.wrong"));
    pick(0); choose("Confession");
    ok("the right pair is accepted", /evidence holds/.test(await accuse()));
    ok("and the case closes", await until(() => $(".closed-box") && !$("#accuse")));
    await wait(600);
    const result = $(".result-text")?.textContent || "";
    ok("the result card counts the wrong accusations", /2 wrong accusations/.test(result) && /no hints/.test(result));
    ok("and gives nothing away", !/Basil|Butler|Confession|alpha/i.test(result));
    let shared; Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => { shared = d; } });
    $("#share-result").click(); await wait();
    ok("sharing sends the card and a link to the case", shared?.text === result && shared.url.endsWith("#/test-case"));
  } catch (e) { out.push("FAIL stopped: " + e.stack); }
  ok("no script errors " + window.errors.join(" | "), !window.errors.length);
  const report = document.createElement("pre"); report.id = "report"; report.textContent = out.join("\n") + "\nEND";
  document.body.replaceChildren(report);
})();
