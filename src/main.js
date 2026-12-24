/*
  main.js: start-up, buttons, mouse and keyboard, main loop.
*/
(function () {
  'use strict';
  const AR = window.AR, $ = (q) => document.querySelector(q), clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const cv = $('#scene'), ctx = cv.getContext('2d'), cam = $('#cam'), S = AR.stage, U = AR.unfold, A = AR.audio, M = AR.mouse;
  AR.calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  AR.coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;   // phone or tablet
  const KEY = 'ar-music-scene';
  const store = { get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }, set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* storage is unavailable, no harm done */ } } };

  /* ------------------------------------------------------------------ */
  /* Buttons: work the same from a pinch, the mouse and the keyboard             */
  /* ------------------------------------------------------------------ */
  const ACTS = {
    play: () => A.play(!A.clock.playing),
    mood: () => { A.setMood(A.mood + 1); sync(); },
    rec: () => { A.record(!A.recording); sync(); },
    clear: () => { const was = S.save(); S.clear(); if (was.objects.length) AR.offerUndo('Everything removed', () => S.load(was)); },
    delete: () => S.discard(U.active ? U.o : S.last),
    dice: (what) => { const o = U.active ? U.o : S.last; if (o) S.dice(o, what); },
    shuffle: () => S.dice(null), surprise: () => { S.surprise(); sync(); },
    open: () => { const o = S.last; if (o && !o.leaving && !U.active) { o.on = true; U.start(o); } },
    mode: (m) => { if (U.o) { U.o.setFlow(m === 'pad'); U.mode(); } },
    undo: () => { const f = undo; undo = null; hush(); if (f) f(); },
    example: () => { S.load(S.EXAMPLE); sync(); },
    restore: () => { S.load(store.get()); sync(); },
    fold: () => U.close(),
    n: (k) => { const o = S.last; if (!o || o.leaving) return; o.setCount(+k); o.say(o.flow ? 'swells per loop: ' + k : AR.fmt.hits(+k)); S.emit('count', o); },
    rerec: () => { if (U.o && U.o.kind === 'voice') AR.mic.listen(U.o); },
    'hint-next': () => AR.hints.next(), 'hint-close': () => { AR.hints.stop(); ui.dirty(); },
    help: () => { if (AR.hints.on) AR.hints.stop(); else AR.hints.start(!AR.camOn); ui.dirty(); },
    full: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); },
    veil: () => { document.body.classList.toggle('veil'); },
    cam: () => boot(true), mouse: () => boot(false),
  };
  /* Sliders of the unfolded view. Every value runs from 0 to 1. */
  const pc = (v) => Math.round(v * 100) + '%', fx = (k) => ({ get: (o) => o.fx[k], set: (o, v) => { o.fx[k] = v; }, text: pc });
  const KNOBS = {
    echo: fx('echo'), verb: fx('verb'), drive: fx('drive'),
    soft: { get: (o) => o.soft, set: (o, v) => { o.soft = v; }, text: pc },
    pitch: { get: (o) => (o.pitch + 12) / 24, set: (o, v) => { o.pitch = Math.round(v * 24 - 12); }, text: (v) => { const n = Math.round(v * 24 - 12); return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n); }, step: 1 / 24 },
    grip: { get: () => U.grip, set: (o, v) => { U.grip = v; }, text: pc },
  };
  const knobs = [...document.querySelectorAll('.knob')], shown = new Map();
  function turn(el, v) { const K = KNOBS[el.dataset.key]; if (!U.o) return; const was = K.get(U.o); K.set(U.o, clamp(v, 0, 1)); if (K.get(U.o) !== was) { dirty = true; S.emit('tuned', U.o); } }
  function showKnobs() { if (!U.o) return; for (const el of knobs) { const K = KNOBS[el.dataset.key], v = K.get(U.o), t = K.text(v), key = t + v.toFixed(3); if (shown.get(el) === key) continue; shown.set(el, key); el.lastElementChild.previousElementSibling.textContent = t; el.style.setProperty('--v', v.toFixed(3)); el.setAttribute('aria-valuenow', Math.round(v * 100)); el.setAttribute('aria-valuetext', t); } }
  for (const el of knobs) { el.setAttribute('aria-valuemin', 0); el.setAttribute('aria-valuemax', 100); el.addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (!d || !U.o) return; const K = KNOBS[el.dataset.key]; turn(el, K.get(U.o) + d * (K.step || 0.05)); e.preventDefault(); e.stopPropagation(); }); }

  let rects = [], rectsAt = 0;
  const ui = AR.ui = {
    dirty() { rectsAt = 0; },
    at(x, y) {
      const now = performance.now();
      if (now - rectsAt > 400) { rectsAt = now; rects = []; for (const el of document.querySelectorAll('[data-act]')) { if (el.offsetParent === null || el.disabled || getComputedStyle(el).visibility === 'hidden') continue; const r = el.getBoundingClientRect(); if (r.width) rects.push([el, r]); } }
      let best = null, bd = 1e9; for (const [el, r] of rects) { const p = el.closest('#corner') ? 4 : 14; if (x < r.left - p || x > r.right + p || y < r.top - p || y > r.bottom + p) continue; const d = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2); if (d < bd) { bd = d; best = el; } }
      return best;
    },
    begin(el, p) {
      const kind = el.dataset.kind || 'tap'; el.classList.add('press');
      if (kind === 'tap') run(el.dataset.act);
      else if (kind === 'drag') { p.bpm0 = A.bpm; p.by = p.y; }
      else if (kind === 'slide') { p.v0 = U.o ? KNOBS[el.dataset.key].get(U.o) : 0; p.sx = p.x; p.sy = p.y; }
      else if (kind === 'hold') { p.hold0 = performance.now(); el.style.setProperty('--k', 0); }
    },
    drag(el, p) {
      const kind = el.dataset.kind;
      if (kind === 'slide') { const r = el.lastElementChild.getBoundingClientRect(); turn(el, p.kind === 'hand' ? p.v0 + (p.x - p.sx + p.sy - p.y) / (r.width * 1.3) : (p.x - r.left) / r.width); return; }      // the mouse points at a value, a hand moves it: right or up is more
      if (kind === 'drag') { const v = Math.round(p.bpm0 + (p.by - p.y) / 5); if (v !== A.bpm) { A.setBpm(v); sync(); } }
      else if (kind === 'hold' && p.hold0) { const k = (performance.now() - p.hold0) / 800; el.style.setProperty('--k', clamp(k, 0, 1)); if (k >= 1) { p.hold0 = 0; run(el.dataset.act); el.style.setProperty('--k', 0); } }
    },
    end(el) { el.classList.remove('press'); if (el.dataset.kind === 'hold') el.style.setProperty('--k', 0); },
    shelfAt(x, y) { if (x > S.SHELF || !document.body.classList.contains('live')) return null; const f = (y / S.H - AR.SLOT0) / AR.SLOTH, i = Math.round(f); return i >= 0 && i < AR.ORDER.length && Math.abs(f - i) < 0.5 ? AR.ORDER[i] : null; },
    setMode(m, o) { document.body.classList.toggle('unfolded', m === 'unfold'); document.body.classList.toggle('own', !!o && o.kind === 'voice'); U.mode(); if (o) { $('#fold-name').textContent = o.info.name; $('#fold').style.setProperty('--c', o.info.color); } this.dirty(); },
  };
  function run(act) { const [name, arg] = act.split(':'); if (name === 'shape') U.shape(arg); else if (ACTS[name]) ACTS[name](arg); ui.dirty(); }
  document.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && !el.dataset.kind) { run(el.dataset.act); if (e.detail) el.blur(); } });
  let active = null; const ptr = { kind: 'dom', x: 0, y: 0 };
  document.addEventListener('pointerdown', (e) => { const el = e.target.closest('[data-kind]'); if (!el) return; active = el; ptr.x = e.clientX; ptr.y = e.clientY; ui.begin(el, ptr); try { el.setPointerCapture(e.pointerId); } catch (x) { /* not critical */ } e.preventDefault(); });
  document.addEventListener('pointermove', (e) => { if (active) { ptr.x = e.clientX; ptr.y = e.clientY; } });
  for (const n of ['pointerup', 'pointercancel']) document.addEventListener(n, () => { if (active) { ui.end(active); active = null; } });

  /* ------------------------------------------------------------------ */
  /* Mouse: press = pinch                                              */
  /* ------------------------------------------------------------------ */
  const at = (e) => { M.x = e.clientX; M.y = e.clientY; M.alive = true; };
  /* Touch screen: every finger is a pinch of its own, two fingers on a shape stretch and turn it. */
  const fingers = new Map(), isTouch = (e) => e.pointerType === 'touch';
  cv.addEventListener('pointerdown', (e) => { if (!isTouch(e)) return; const p = { id: 'touch' + e.pointerId, kind: 'touch', alive: true, down: true, x: e.clientX, y: e.clientY, speed: 0 }; cv.setPointerCapture(e.pointerId); fingers.set(e.pointerId, p); AR.touches.push(p); S.pointers.push(p); S.down(p, performance.now()); });
  cv.addEventListener('pointermove', (e) => { const p = fingers.get(e.pointerId); if (p) { p.x = e.clientX; p.y = e.clientY; } });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, (e) => { const p = fingers.get(e.pointerId); if (!p) return; p.x = e.clientX; p.y = e.clientY; p.travel = Math.max(p.travel || 0, Math.hypot(p.x - p.x0, p.y - p.y0)); p.down = false; S.up(p, performance.now()); fingers.delete(e.pointerId); AR.touches.splice(AR.touches.indexOf(p), 1); });
  cv.addEventListener('pointermove', (e) => { if (!isTouch(e)) at(e); }); cv.addEventListener('pointerleave', () => { if (!M.down) M.alive = false; });
  cv.addEventListener('pointerdown', (e) => { if (e.button || isTouch(e)) return; at(e); cv.setPointerCapture(e.pointerId); S.pointers.includes(M) || S.pointers.push(M); M.down = true; S.down(M, performance.now()); });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, (e) => { if (!M.down || isTouch(e)) return; at(e); M.down = false; S.up(M, performance.now()); });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const h = S.pick(M.x, M.y, M), o = h && h.o; if (!o) return; if (e.shiftKey || e.altKey) { o.rotTo = (o.rotTo !== undefined ? o.rotTo : Math.round(o.rot / o.stepAngle()) * o.stepAngle()) + Math.sign(e.deltaY || e.deltaX) * o.stepAngle(); o.say(AR.fmt.shift(o)); } else { o.size = clamp(o.size * Math.exp(-e.deltaY * 0.0012), 0.45, 1.75); o.say('volume ' + AR.fmt.db(o.gain())); } S.emit('transformed', o); }, { passive: false });
  cv.addEventListener('dblclick', (e) => { if (AR.coarse) return; const h = S.pick(e.clientX, e.clientY, M); if (h && h.o && !U.active) { h.o.on = true; U.start(h.o); } });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());

  addEventListener('keydown', (e) => {
    if (undo && (e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !e.shiftKey) { ACTS.undo(); e.preventDefault(); return; }
    if (!document.body.classList.contains('live') || e.metaKey || e.ctrlKey) return;
    if (e.target.closest && e.target.closest('button,[tabindex]') && (e.key === 'Enter' || e.key === ' ')) return;
    const o = S.last && !S.last.leaving ? S.last : null, k = e.key.toLowerCase(), c = e.code; let used = true;
    if (k === ' ') ACTS.play(); else if (k === 'escape') U.close(); else if (c === 'KeyR') ACTS.rec(); else if (c === 'KeyF') ACTS.full(); else if (c === 'KeyD') document.body.classList.toggle('debug'); else if (c === 'KeyB') ACTS.veil(); else if (c === 'KeyH') ACTS.help(); else if (undo && c === 'KeyZ') ACTS.undo();
    else if (o && k >= '1' && k <= '5') { o.setCount(+k); o.say(AR.fmt.hits(+k)); S.emit('count', o); }
    else if (o && (k === 'enter' || c === 'KeyW')) { if (U.active) U.close(); else U.start(o); }
    else if (o && (k === 'delete' || k === 'backspace')) S.discard(o); else if (o && c === 'KeyG') S.dice(o, 'both'); else if (o && c === 'KeyM') S.toggle(o);
    else if (o && (k === 'arrowup' || k === 'arrowdown')) { o.size = clamp(o.size * (k === 'arrowup' ? 1.06 : 0.94), 0.45, 1.75); o.say('volume ' + AR.fmt.db(o.gain())); S.emit('transformed', o); }
    else if (o && (k === 'arrowleft' || k === 'arrowright')) { o.rotTo = (Math.round((o.rotTo !== undefined ? o.rotTo : o.rot) / o.stepAngle()) + (k === 'arrowright' ? 1 : -1)) * o.stepAngle(); o.say(AR.fmt.shift(o)); S.emit('transformed', o); }
    else used = false; if (used) e.preventDefault();
  });
  $('#tempo').addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { A.setBpm(A.bpm + d); sync(); e.preventDefault(); e.stopPropagation(); } });

  /* ------------------------------------------------------------------ */
  /* Shelf, labels, sizes                                             */
  /* ------------------------------------------------------------------ */
  const shelf = $('#shelf');
  AR.ORDER.forEach((kind, i) => {
    const info = AR.INFO[kind], b = document.createElement('button'), g = document.createElement('canvas'), n = document.createElement('span'); n.textContent = info.name; b.append(g, n); b.style.top = (AR.SLOT0 + i * AR.SLOTH) * 100 + '%'; b.dataset.kindof = kind; shelf.append(b);
    b.addEventListener('click', () => { const o = S.create(kind, S.SHELF, (AR.SLOT0 + i * AR.SLOTH) * S.H); S.autoPlace(o); S.emit('placed', o); });
    const k = 2, s = 58; g.width = g.height = s * k; const c = g.getContext('2d'), o = new AR.Obj(kind, 0, 0); c.scale(k, k); AR.figure(c, s / 2, s / 2, s * 0.42, o, AR.vertsOf(o)); c.fillStyle = info.color; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1; c.beginPath(); c.arc(s / 2, s / 2, s * 0.46, 0, 7); c.stroke();
    if (kind === 'voice') { c.strokeStyle = c.fillStyle = '#fff'; c.lineWidth = 2; c.lineCap = 'round'; c.beginPath(); c.moveTo(s / 2, 20); c.lineTo(s / 2, 27); c.lineWidth = 8; c.stroke(); c.lineWidth = 2; c.beginPath(); c.arc(s / 2, 27, 8, 0, Math.PI); c.moveTo(s / 2, 35); c.lineTo(s / 2, 39); c.stroke(); }   // a microphone
  });
  for (const el of document.querySelectorAll('[data-act^="shape:"] canvas')) {
    const name = el.parentNode.dataset.act.slice(6), c = el.getContext('2d'), w = 60, h = 34; el.width = w * 2; el.height = h * 2; c.scale(2, 2); c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = '#fff'; c.beginPath(); const W = AR.E.SHAPES[name](); for (let i = 0; i <= 128; i++) { const x = 4 + (w - 8) * i / 128, y = h / 2 - W[(i * 4) % 512] * (h / 2 - 4); if (i) c.lineTo(x, y); else c.moveTo(x, y); } c.stroke();
  }
  let dirty = false;                                           // there is something to save
  function sync() {
    dirty = true;
    $('#tempo b').textContent = A.bpm; $('#tempo').setAttribute('aria-valuenow', A.bpm); $('#mood b').textContent = AR.E.MOODS[A.mood].name;
    $('#play').classList.toggle('on', A.clock.playing); $('#play').setAttribute('aria-label', A.clock.playing ? 'Pause' : 'Play'); $('#play span').textContent = A.clock.playing ? 'pause' : 'play';
    $('#rec').classList.toggle('on', A.recording); if (!A.recording) $('#rec span').textContent = 'record'; ui.dirty();
  }
  function resize() {
    const W = innerWidth, H = innerHeight, r = Math.min(2, window.devicePixelRatio || 1); cv.width = Math.round(W * r); cv.height = Math.round(H * r); ctx.setTransform(r, 0, 0, r, 0, 0); S.resize(W, H); document.documentElement.style.setProperty('--shelf', S.SHELF + 'px');
    const v = AR.view; v.layout(W, H, cam.videoWidth || 1280, cam.videoHeight || 720); Object.assign(cam.style, { width: v.vw * v.s + 'px', height: v.vh * v.s + 'px', left: v.ox + 'px', top: v.oy + 'px' }); if (U.active) U.layout(); ui.dirty(); intro.resize(W, H, r);
  }
  addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 350));   // iPhones report the new size late
  cam.addEventListener('resize', resize); cam.addEventListener('loadedmetadata', resize);

  let toastT = 0, undo = null; const note = $('#toast'), hush = () => { toastT = 0; note.hidden = true; ui.dirty(); };
  const toast = AR.report = (t, ms) => { note.firstElementChild.textContent = t; note.lastElementChild.hidden = true; note.hidden = false; toastT = performance.now() + (ms || 7000); ui.dirty(); };
  /* Anything that destroys work can be taken back for a few seconds, by hand too. */
  AR.offerUndo = (t, f) => { toast(t, 8000); undo = f; note.lastElementChild.hidden = false; };
  A.onHit = (id, i) => { const o = S.byId(id); if (o) { o.flash[i] = 1; o.pulse = o.flow ? 0 : 1; } };
  A.onPlay = sync;
  A.onSaved = (f) => toast('Recorded ' + AR.fmt.n(f.seconds, 1) + ' s. File ' + f.name + ' is in your downloads folder.');
  S.onEvent = (n, d) => { AR.hints.event(n, d); if (n !== 'pinch') dirty = true; if (n === 'remove' && !S.objects.some((o) => !o.leaving)) A.play(false); };   // an empty stage stops the clock, so the next shape starts on the first beat
  AR.hints.bind($('#hint'));

  /* ------------------------------------------------------------------ */
  /* Start screen: the same loops spin silently                            */
  /* ------------------------------------------------------------------ */
  const intro = {
    el: $('#intro'), cv: $('#poster'), c: $('#poster').getContext('2d'), list: null, W: 0, H: 0,
    resize(W, H, r) { if (this.el.hidden) return; this.W = W; this.H = H; this.cv.width = W * r; this.cv.height = H * r; this.c.setTransform(r, 0, 0, r, 0, 0); const m = Math.min(W * 0.5, H), B = [['kick', 0.27, 0.36, 0.250, 4], ['bass', 0.455, 0.70, 0.185, 3], ['snare', 0.10, 0.78, 0.130, 2], ['keys', 0.475, 0.215, 0.110, 5], ['hat', 0.285, 0.845, 0.085, 4], ['pad', 0.075, 0.17, 0.095, 0]];
      this.list = B.map(([k, x, y, r0, n]) => { const o = new AR.Obj(k, x * W * (W < H ? 1.6 : 1), y * H * (W < H ? 0.36 : 1)); o.setCount(n, true); o.R = r0 * m; return o; }); },
    frame(now) {
      if (this.el.hidden || !this.list) return; const c = this.c, pos = AR.calm ? 3 : now / 1000 * 106 * 4 / 60; c.clearRect(0, 0, this.W, this.H);
      for (const o of this.list) {
        const k = Math.floor(pos / o.d), i = ((k - o.rotSteps()) % o.S + o.S) % o.S, f = pos / o.d - k, hit = o.kind !== 'pad' && o.steps[i].on ? Math.exp(-f * o.d * 1.1) : 0;
        c.globalCompositeOperation = 'source-over'; AR.figure(c, o.x, o.y, o.R * (1 + 0.05 * hit), o, AR.vertsOf(o)); c.fillStyle = o.kind === 'hat' ? '#fff' : o.info.color; c.fill();
        c.globalCompositeOperation = 'source-over'; c.strokeStyle = '#8a8a8a'; c.lineWidth = 1.5; c.beginPath(); c.arc(o.x, o.y, o.R, 0, 7); c.stroke(); const a = -Math.PI / 2 + 2 * Math.PI * ((pos / o.d / o.S) % 1); c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o.x + Math.cos(a) * o.R, o.y + Math.sin(a) * o.R); c.stroke();
        for (let s = 0; s < o.S; s++) { if (o.kind === 'pad' || !o.steps[s].on) continue; const q = o.angle(s); c.fillStyle = '#8a8a8a'; c.beginPath(); c.arc(o.x + Math.cos(q) * o.R, o.y + Math.sin(q) * o.R, s === i ? 5 + 7 * hit : 5, 0, 7); c.fill(); }
      }
    },
  };

  /* ------------------------------------------------------------------ */
  /* Start-up                                                              */
  /* ------------------------------------------------------------------ */
  function camError(e) {
    const n = e && e.name; if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'This browser does not give the camera to pages opened from disk. Run start.command or open index.html in Chrome.';
    if (n === 'NotAllowedError') return 'The browser blocked the camera. Allow it in the site settings (the icon to the left of the address). If that does not help, check System Settings, Privacy & Security, Camera.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera found. Connect one and try again, or start with the mouse.'; if (n === 'NotReadableError') return 'Another program is using the camera. Close it and try again.'; return 'The camera did not start: ' + (e && e.message || e);
  }
  let booting = false;
  async function boot(withCam) {
    if (booting) return; booting = true;
    if (AR.coarse && Math.min(screen.width, screen.height) < 700 && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().then(() => screen.orientation.lock('landscape')).catch(() => {});   // Android turns the screen by itself, iPhones cannot
    const msg = $('#intro-msg'), btn = $('#go-cam'); msg.textContent = withCam ? 'Starting sound and camera' : 'Starting sound'; btn.disabled = true;
    try { await A.start(); } catch (e) { console.error(e); msg.textContent = 'Sound did not start: ' + (e.message || e) + '. Open the page in an up-to-date Chrome.'; btn.disabled = false; booting = false; return; }
    if (withCam) {
      try { if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no access to the camera'); const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 60 }, facingMode: 'user' } }); cam.srcObject = st; await cam.play(); AR.camOn = true; }
      catch (e) { console.warn(e); msg.textContent = camError(e); btn.disabled = false; booting = false; return; }
    }
    intro.el.hidden = true; document.body.classList.add('live'); document.body.classList.toggle('nocam', !withCam); resize(); sync(); $('#empty').hidden = false; $('#restore').hidden = !((store.get() || {}).objects || []).length; stayAwake();
    if (withCam) {
      try { await AR.tracker.load((t) => toast(t + '…', 60000)); AR.tracker.follow(cam); hush(); }
      catch (e) { console.error(e); toast('Hand tracking did not start: ' + (e.message || e) + '. You can use the mouse for now.', 20000); AR.hints.start(true); return; }
    }
    AR.hints.start(!withCam);
  }
  /* A call, a timer or another tab can stop the sound. Any tap brings it back. */
  for (const n of ['pointerup', 'touchend', 'keydown']) document.addEventListener(n, () => { if (A.ready && A.ctx.state !== 'running') A.wake(); }, true);
  setInterval(() => { if (!A.ready || document.hidden) return; const off = A.ctx.state !== 'running'; if (off) toast('The sound is paused. Tap the screen to turn it on.', 3000); }, 1500);
  /* Hands do not touch the mouse, so the laptop would otherwise turn the screen off. */
  async function stayAwake() { try { AR.lock = await navigator.wakeLock.request('screen'); } catch (e) { /* not supported */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && document.body.classList.contains('live')) { stayAwake(); if (A.ready) A.wake(); } });

  /* ------------------------------------------------------------------ */
  /* Main loop                                                        */
  /* ------------------------------------------------------------------ */
  let last = performance.now(), fps = 60, savedAt = 0; const bar = $('#tools');
  function frame(now) {
    now = performance.now(); const dt = clamp((now - last) / 1000, 0.001, 0.1); last = now; fps += (1 / dt - fps) * 0.05;
    if (!intro.el.hidden) intro.frame(now);
    else {
      AR.hands.frame(now, dt); S.frame(now, dt); U.frame(now, dt); AR.draw(ctx, now); AR.hints.frame(now); if (active) ui.drag(active, ptr);
      const live = S.objects.some((o) => !o.leaving); $('#empty').hidden = live || !!S.seed; const pick = S.last && !S.last.leaving ? S.last : null; if (bar.hidden !== !pick) { bar.hidden = !pick; ui.dirty(); }
      if (pick) { const name = bar.firstElementChild; if (name.textContent !== pick.info.name) { name.textContent = pick.info.name; name.style.borderColor = pick.info.color; ui.dirty(); } bar.classList.toggle('wait', !pick.ready()); for (const b of bar.children) if (b.dataset.act) b.classList.toggle('now', b.dataset.act === 'n:' + pick.n); }
      const g = S.pointers.find((p) => p.grab && p.grab.mode === 'move' && !p.grab.spawn && p.travel > 20); document.body.classList.toggle('back', !!(g && g.grab.o.x < S.SHELF * 1.7)); document.body.classList.toggle('over', !!(g && g.grab.o.x < S.SHELF));
      const lit = S.seed && S.seed.kind || (S.pointers.find((p) => p.hot && p.hot.type === 'shelf') || { hot: {} }).hot.kind; for (const b of shelf.children) b.classList.toggle('lit', b.dataset.kindof === lit); const hotEl = S.pointers.filter((p) => p.hot && p.hot.type === 'ui').map((p) => p.hot.el); for (const [el] of rects) el.classList.toggle('hot', hotEl.includes(el));
      if (A.recording) { const s = (now - A.recStart) / 1000; $('#rec span').textContent = Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }
      if (dirty && now - savedAt > 2500 && live) { savedAt = now; dirty = false; store.set(S.save()); }
      if (toastT && now > toastT) { hush(); undo = null; }
      showKnobs();
      if (document.body.classList.contains('debug')) { const T = AR.tracker, h = AR.hands.list.filter((q) => q.alive).map((q) => `pinch ${AR.fmt.n(q.gap, 2)}${q.fist ? ', fist' : ''}`); $('#debug').textContent = `screen ${Math.round(fps)} fps\ncamera ${cam.videoWidth || 0}×${cam.videoHeight || 0}, tracking ${Math.round(T.fps)} times/s\nper frame ${AR.fmt.n(T.ms, 1)} ms (${T.delegate || 'none'}, ${T.mode || 'none'})\nsound output ${Math.round(A.latencyMs())} ms\n${h.join('\n')}`; }
    }
    requestAnimationFrame(frame);
  }
  if (AR.coarse) { document.body.classList.add('touch'); $('#go-mouse').textContent = 'No camera, use touch'; if (!document.documentElement.requestFullscreen) $('[data-act=full]').hidden = true; }
  resize(); sync(); requestAnimationFrame(frame); AR.boot = boot;
})();
