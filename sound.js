// Detective Duo sound: everything is synthesised with Web Audio (no audio files, no network).
(() => {
  "use strict";
  const KEY = "dd:audio";
  let pref = { fx: true, amb: false };
  try { Object.assign(pref, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { /* ignore */ }
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null, master = null, amb = null;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch { /* ignore */ } };

  // ---------- synth building blocks ----------
  const nbuf = (c) => c._nb || (c._nb = (() => { const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })());
  function tone(c, out, { f = 440, f2 = null, type = "sine", t = 0, a = 0.004, d = 0.2, v = 0.2, det = 0 }) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + d); o.detune.value = det;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(v, 0.0002), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    o.connect(g).connect(out); o.start(t); o.stop(t + a + d + 0.05);
  }
  function noise(c, out, { t = 0, a = 0.003, d = 0.1, v = 0.2, type = "lowpass", freq = 1500, f2 = null, q = 0.7 }) {
    const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    s.buffer = nbuf(c); fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(freq, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(v, 0.0002), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    s.connect(fl).connect(g).connect(out); s.start(t, Math.random() * 1.5); s.stop(t + a + d + 0.05);
  }
  const arp = (c, o, t, notes, step, opt) => notes.forEach((f, i) => tone(c, o, { f, t: t + i * step, ...opt }));

  // ---------- the sound set ----------
  const S = {
    click: (c, o, t) => { tone(c, o, { f: 1500, f2: 900, type: "triangle", t, d: 0.035, v: 0.07 }); noise(c, o, { t, d: 0.015, v: 0.04, type: "highpass", freq: 4000 }); },
    key: (c, o, t) => { const j = 1 + Math.random() * 0.25; noise(c, o, { t, d: 0.022, v: 0.14, type: "highpass", freq: 2800 * j, q: 0.9 }); tone(c, o, { f: 700 * j, f2: 300, type: "square", t, d: 0.02, v: 0.035 }); tone(c, o, { f: 120, f2: 70, t, d: 0.03, v: 0.1 }); },
    pop: (c, o, t) => { tone(c, o, { f: 480, f2: 760, type: "sine", t, d: 0.1, v: 0.11 }); tone(c, o, { f: 960, f2: 1200, type: "sine", t: t + 0.03, d: 0.08, v: 0.04 }); },
    paper: (c, o, t) => { noise(c, o, { t, a: 0.03, d: 0.22, v: 0.16, type: "bandpass", freq: 1400, f2: 3200, q: 0.6 }); noise(c, o, { t: t + 0.11, a: 0.02, d: 0.12, v: 0.09, type: "bandpass", freq: 2400, q: 0.8 }); },
    pin: (c, o, t) => { tone(c, o, { f: 320, f2: 140, t, d: 0.07, v: 0.16 }); noise(c, o, { t, d: 0.02, v: 0.1, type: "highpass", freq: 3000 }); },
    stamp: (c, o, t) => { tone(c, o, { f: 140, f2: 38, t, a: 0.003, d: 0.28, v: 0.7 }); noise(c, o, { t, d: 0.14, v: 0.45, type: "lowpass", freq: 900, f2: 200 }); noise(c, o, { t: t + 0.004, d: 0.03, v: 0.18, type: "highpass", freq: 3500 }); },
    solve: (c, o, t) => { S.stamp(c, o, t); arp(c, o, t + 0.2, [523.25, 659.25, 783.99, 1046.5], 0.09, { type: "triangle", d: 0.45, v: 0.14 }); tone(c, o, { f: 261.6, t: t + 0.2, type: "sine", d: 0.9, v: 0.12 }); },
    closed: (c, o, t) => { S.stamp(c, o, t); [[261.63, 329.63, 392, 523.25], [293.66, 369.99, 440, 587.33]].forEach((ch, k) => ch.forEach((f) => tone(c, o, { f, t: t + 0.25 + k * 0.4, type: "triangle", d: 1.4, v: 0.1 }))); arp(c, o, t + 0.9, [783.99, 987.77, 1174.66, 1567.98], 0.12, { type: "sine", d: 0.9, v: 0.1 }); },
    wrong: (c, o, t) => { tone(c, o, { f: 170, f2: 120, type: "sawtooth", t, d: 0.22, v: 0.09 }); tone(c, o, { f: 176, f2: 124, type: "square", t, d: 0.22, v: 0.05, det: 15 }); },
    sting: (c, o, t) => { tone(c, o, { f: 90, f2: 36, t, a: 0.005, d: 0.9, v: 0.55 }); noise(c, o, { t, d: 0.5, v: 0.35, type: "lowpass", freq: 1800, f2: 150 }); tone(c, o, { f: 987.77, t: t + 0.02, type: "sine", d: 1.4, v: 0.1 }); tone(c, o, { f: 1046.5, t: t + 0.02, type: "sine", d: 1.4, v: 0.09, det: -8 }); tone(c, o, { f: 220, f2: 233, type: "sawtooth", t, a: 0.25, d: 1.0, v: 0.06 }); },
    twang: (c, o, t) => { [220, 330, 440].forEach((f, i) => tone(c, o, { f: f * 1.02, f2: f, type: "triangle", t, a: 0.002, d: 0.9 - i * 0.2, v: 0.14 / (i + 1) })); noise(c, o, { t, d: 0.03, v: 0.1, type: "highpass", freq: 3000 }); tone(c, o, { f: 1318.5, t: t + 0.08, type: "sine", d: 0.5, v: 0.08 }); tone(c, o, { f: 1760, t: t + 0.15, type: "sine", d: 0.6, v: 0.07 }); },
    slack: (c, o, t) => { tone(c, o, { f: 380, f2: 110, type: "sine", t, d: 0.4, v: 0.1 }); noise(c, o, { t, a: 0.05, d: 0.3, v: 0.05, type: "bandpass", freq: 900, f2: 300 }); },
    ding: (c, o, t) => { tone(c, o, { f: 1318.5, t, type: "sine", d: 0.5, v: 0.12 }); tone(c, o, { f: 1975.5, t: t + 0.05, type: "sine", d: 0.4, v: 0.06 }); }
  };

  // ---------- live playback ----------
  function ensure() {
    if (!AC) return null;
    if (!ctx) {
      ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.7;
      const comp = ctx.createDynamicsCompressor(); master.connect(comp).connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  // Sound effects: ElevenLabs-generated clips in assets/audio/sfx/<name>.mp3. Until a clip has loaded (or if it fails), the synth version plays instead.
  const fxBuf = {};
  let fxLoading = false;
  function loadFx(c) {
    if (fxLoading) return; fxLoading = true;
    Object.keys(S).forEach((n) => {
      fetch(`assets/audio/sfx/${n}.mp3`).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then((ab) => c.decodeAudioData(ab)).then((b) => { fxBuf[n] = b; }).catch(() => { /* keep the synth fallback */ });
    });
  }
  function play(name, vol = 1) {
    if (!pref.fx || !S[name]) return;
    const c = ensure(); if (!c) return;
    loadFx(c);
    const g = c.createGain(); g.gain.value = vol; g.connect(master);
    if (fxBuf[name]) { const src = c.createBufferSource(); src.buffer = fxBuf[name]; src.connect(g); src.start(); return; }
    try { S[name](c, g, c.currentTime + 0.001); } catch { /* never break the game over a sound */ }
  }

  // ---------- ambience: low room tone, rain on glass, slow drone ----------
  // Rain ambience: an ElevenLabs-generated loop (assets/audio/rain-ambience.mp3). If it can't load, fall back to the synthesised version.
  const RAIN_URL = "assets/audio/rain-ambience.mp3";
  let rainBuf;
  function loadRain(c) {
    if (!rainBuf) rainBuf = fetch(RAIN_URL).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then((ab) => c.decodeAudioData(ab)).catch(() => null);
    return rainBuf;
  }
  function synthAmb(c, out, nodes) {
    const src = (hz, type, q, gain, lfoHz) => {
      const s = c.createBufferSource(); s.buffer = nbuf(c); s.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = hz; f.Q.value = q;
      const g = c.createGain(); g.gain.value = gain; s.connect(f).connect(g).connect(out); s.start();
      let lfo = null;
      if (lfoHz) { lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = lfoHz; lg.gain.value = gain * 0.5; lfo.connect(lg).connect(g.gain); lfo.start(); }
      return [s, lfo];
    };
    nodes.push(...src(380, "lowpass", 0.5, 0.16, 0.05), ...src(4200, "bandpass", 0.4, 0.035, 0.11));
    [55, 82.41].forEach((f) => { const o = c.createOscillator(), g = c.createGain(); o.type = "sine"; o.frequency.value = f; g.gain.value = 0.02; o.connect(g).connect(out); o.start(); nodes.push(o); });
  }
  function startAmb() {
    const c = ensure(); if (!c || amb) return;
    const out = c.createGain(); out.gain.value = 0; out.connect(master);
    const me = { out, nodes: [] }; amb = me;
    out.gain.linearRampToValueAtTime(0.5, c.currentTime + 2.5);
    loadRain(c).then((buf) => {
      if (amb !== me) return; // switched off while loading
      if (!buf) return synthAmb(c, out, me.nodes);
      const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(out); s.start(); me.nodes.push(s);
    });
  }
  function stopAmb() {
    if (!amb || !ctx) return;
    const { out, nodes } = amb; amb = null;
    out.gain.cancelScheduledValues(ctx.currentTime); out.gain.setValueAtTime(out.gain.value, ctx.currentTime); out.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8);
    setTimeout(() => { nodes.forEach((n) => { try { n && n.stop(); } catch { /* already stopped */ } }); try { out.disconnect(); } catch { /* ignore */ } }, 1000);
  }

  // ---------- controls ----------
  function paint() {
    const f = document.getElementById("sfx-toggle"), a = document.getElementById("amb-toggle");
    const row = (el, label, on) => (el.classList.contains("mi") ? `<span class="mi-l">${label}</span><b class="mi-s">${on ? "On" : "Off"}</b>` : "");
    if (f) { f.setAttribute("aria-pressed", String(pref.fx)); f.setAttribute("aria-checked", String(pref.fx)); f.innerHTML = window.icon(pref.fx ? "sound" : "mute") + row(f, "Sound effects", pref.fx); f.title = pref.fx ? "Sound effects: on" : "Sound effects: off"; }
    if (a) { a.innerHTML = window.icon("rain") + row(a, "Rain", pref.amb); a.setAttribute("aria-pressed", String(pref.amb)); a.setAttribute("aria-checked", String(pref.amb)); a.classList.toggle("on", pref.amb); a.title = pref.amb ? "Ambience: on" : "Ambience: off"; }
    document.getElementById("menu-btn")?.classList.toggle("amb", pref.amb);
  }
  function setFx(v) { pref.fx = v; save(); paint(); if (v) play("click"); }
  function setAmb(v) { pref.amb = v; save(); paint(); v ? startAmb() : stopAmb(); }
  document.addEventListener("click", (e) => {
    if (e.target.closest("#sfx-toggle")) setFx(!pref.fx);
    else if (e.target.closest("#amb-toggle")) setAmb(!pref.amb);
  });
  // ambience that was left on last time can only start after a user gesture
  if (pref.amb) { const kick = () => { document.removeEventListener("pointerdown", kick); if (pref.amb) startAmb(); }; document.addEventListener("pointerdown", kick); }
  document.addEventListener("DOMContentLoaded", paint); paint();

  // ---------- test hook: render a sound offline and report loudness ----------
  async function test(name) {
    const oc = new OfflineAudioContext(1, 44100 * 4, 44100), g = oc.createGain(); g.connect(oc.destination);
    S[name](oc, g, 0.001);
    const d = (await oc.startRendering()).getChannelData(0); let peak = 0, sum = 0;
    for (let i = 0; i < d.length; i++) { const x = Math.abs(d[i]); if (x > peak) peak = x; sum += d[i] * d[i]; }
    return { name, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4) };
  }
  window.SFX = { play, _fx: fxBuf, names: Object.keys(S), _test: test, setFx, setAmb, get prefs() { return { ...pref }; } };
})();
