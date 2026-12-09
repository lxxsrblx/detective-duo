(() => {
  const C = window.CASE;
  const KEY = "coldcase:" + C.id;
  const $ = (s) => document.querySelector(s);
  let state = JSON.parse(localStorage.getItem(KEY) || "null") || { solved: [], notes: "" };
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));

  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const sha = async (s) => {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  };

  const unlockedSet = () => state.solved.length; // set N unlocks after N objectives
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

  function render() {
    $("#title").textContent = C.title;
    $("#tagline").textContent = C.tagline;
    $("#briefing").innerHTML = `<h2>The Case</h2>${C.briefing}` +
      (state.solved.length === C.objectives.length ? `<div class="closed"><h2>Case Closed</h2>${C.epilogue}</div>` : "");

    const un = unlockedSet();
    $("#evidence").innerHTML = `<h2>Evidence Box</h2><p class="dim">${state.solved.length}/${C.objectives.length} objectives solved · new files appear as you solve them.</p>` +
      C.docs.filter((d) => d.set <= un).map((d) => `
        <article class="doc ${d.kind}${d.set === un && un > 0 ? " fresh" : ""}">
          <h3>${esc(d.title)}</h3><div class="meta">${esc(d.meta)}</div>${d.body}
        </article>`).join("");

    $("#suspects").innerHTML = `<h2>Suspects &amp; Persons of Interest</h2><div class="cards">` +
      C.suspects.map((s) => `<div class="card"><h3>${esc(s.name)}</h3><div class="meta">${esc(s.role)}</div><p>${esc(s.note)}</p></div>`).join("") + `</div>`;

    $("#objectives").innerHTML = `<h2>Objectives</h2>` + C.objectives.map((o, i) => {
      const done = state.solved.includes(i);
      const open = i === 0 || state.solved.includes(i - 1);
      if (done) return `<div class="obj done"><h3>Objective ${i + 1} ✔</h3><p>${esc(o.q)}</p><p class="ok">${esc(o.solved || "Solved.")}</p></div>`;
      if (!open) return `<div class="obj locked"><h3>Objective ${i + 1}</h3><p class="dim">🔒 Solve objective ${i} first.</p></div>`;
      return `<div class="obj" data-i="${i}"><h3>Objective ${i + 1}</h3><p>${esc(o.q)}</p>
        <form><input autocomplete="off" placeholder="${esc(o.placeholder)}"><button>Submit</button></form>
        <p class="msg"></p><button class="link hintbtn" type="button">Need a hint?</button><p class="hint" hidden>${esc(o.hint)}</p></div>`;
    }).join("");

    document.querySelectorAll(".obj form").forEach((f) => {
      const box = f.closest(".obj");
      const i = +box.dataset.i;
      f.onsubmit = async (e) => {
        e.preventDefault();
        const h = await sha(norm(f.querySelector("input").value));
        if (C.objectives[i].answers.includes(h)) {
          state.solved.push(i); save(); render(); show("objectives");
        } else {
          const m = box.querySelector(".msg"); m.textContent = "Not quite. Check the files again."; m.className = "msg bad";
        }
      };
      box.querySelector(".hintbtn").onclick = () => (box.querySelector(".hint").hidden = false);
    });
  }

  function show(tab) {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === tab));
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    scrollTo(0, 0);
  }

  $("#tabs").onclick = (e) => e.target.dataset.tab && show(e.target.dataset.tab);
  $("#notebook").value = state.notes;
  $("#notebook").oninput = (e) => { state.notes = e.target.value; save(); };
  $("#reset").onclick = () => { if (confirm("Wipe all progress and notes on this device?")) { localStorage.removeItem(KEY); location.reload(); } };
  render();
})();
