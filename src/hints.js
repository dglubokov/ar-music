/*
  hints.js: step-by-step tutorial. Each step waits until the person makes the gesture and shows it with a drawn hand.
*/
(function () {
  'use strict';
  const AR = window.AR, TAU = Math.PI * 2, clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const seg = (t, a, b) => { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
  const P = AR.poses;

  /* ---------------- small animations ---------------- */
  function hand(c, pose, x, y, k, flip) {                       // silhouette: a palm and five thick fingers
    const s = P.place(pose, x, y, k, 0, flip), line = (ids, w) => { c.lineWidth = w; c.beginPath(); ids.forEach((i, q) => (q ? c.lineTo(s[i][0], s[i][1]) : c.moveTo(s[i][0], s[i][1]))); c.stroke(); };
    c.lineCap = c.lineJoin = 'round';
    for (const [col, grow] of [['#fff', 4], ['#000', 0]]) {
      c.strokeStyle = c.fillStyle = col; c.beginPath(); [0, 1, 2, 5, 9, 13, 17].forEach((i, q) => (q ? c.lineTo(s[i][0], s[i][1]) : c.moveTo(s[i][0], s[i][1]))); c.closePath(); c.fill(); c.lineWidth = k * 0.22 + grow; c.stroke();
      for (let f = 4; f >= 1; f--) line([1 + f * 4, 2 + f * 4, 3 + f * 4, 4 + f * 4], k * (f === 4 ? 0.17 : 0.20) + grow); line([1, 2, 3, 4], k * 0.22 + grow);
    }
  }
  function shape(c, n, x, y, r, col, rot, off) {
    const at = AR.PATTERN[16][n], o = { kind: 'kick' }; AR.figure(c, x, y, r, o, at.map((i) => ({ a: -Math.PI / 2 + i * TAU / 16 + (rot || 0), k: 1 }))); if (off) { c.strokeStyle = col; c.lineWidth = 2.5; c.stroke(); } else { c.fillStyle = col; c.fill(); }
    c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 1; c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
  }
  function wave(c, x0, x1, y, amp, bump, at, col) { c.strokeStyle = col; c.lineWidth = 4; c.lineJoin = 'round'; c.beginPath(); for (let i = 0; i <= 80; i++) { const u = i / 80, v = Math.sin(u * TAU) * 0.55 + bump * Math.exp(-Math.pow((u - at) / 0.09, 2)); const px = x0 + (x1 - x0) * u, py = y - v * amp; if (i) c.lineTo(px, py); else c.moveTo(px, py); } c.stroke(); }
  function bar(c, x, y, words, now, w) { c.font = AR.font(17, 600); c.textAlign = 'center'; c.textBaseline = 'middle'; words.forEach((s, i) => { c.fillStyle = '#000'; c.fillRect(x + i * w, y, w, 30); if (i === now) { c.fillStyle = '#fff'; c.fillRect(x + i * w + 2, y + 2, w - 4, 26); } c.fillStyle = i === now ? '#000' : '#fff'; c.fillText(s, x + i * w + w / 2, y + 16); }); }
  const RED = '#F03A2E', BLUE = '#3F7BFF', GREEN = '#1FBF7A', PINK = '#FF7FAE', YEL = '#FFC61A';
  const openHalf = P.mix(P.open, P.pinch, 0.25);

  const SCENES = {
    take(c, t, W, H) { const g = seg(t, 0.12, 0.24) - seg(t, 0.74, 0.84), m = seg(t, 0.28, 0.66), x = 30 + (W - 70) * m, y = H * 0.36 + 8 * Math.sin(m * Math.PI); shape(c, 4, 30, H * 0.36, 15, 'rgba(240,58,46,0.35)', 0); shape(c, 4, x, y, 15 + 5 * m, RED); hand(c, P.mix(openHalf, P.pinch, g), x + 2, y, 30); },
    toggle(c, t, W, H) { const g = seg(t, 0.25, 0.33) - seg(t, 0.38, 0.46), off = t > 0.36 && t < 0.86; shape(c, 4, W * 0.42, H * 0.36, 25, RED, 0, off); hand(c, P.mix(openHalf, P.pinch, g + (seg(t, 0.75, 0.83) - seg(t, 0.88, 0.95))), W * 0.44, H * 0.36, 30); },
    size(c, t, W, H) { const k = 0.5 - 0.5 * Math.cos(t * TAU), d = 26 + 26 * k, rot = 0.6 * k; const x = W / 2, y = H * 0.38; shape(c, 3, x, y, 14 + 18 * k, BLUE, rot); hand(c, P.pinch, x - d * Math.cos(rot * 0.6), y - d * Math.sin(rot * 0.6), 26, true); hand(c, P.pinch, x + d * Math.cos(rot * 0.6), y + d * Math.sin(rot * 0.6), 26); },
    count(c, t, W, H) { const on = t > 0.4 && t < 0.92; shape(c, on ? 3 : 4, W * 0.2, H * 0.62, 25, RED); bar(c, W * 0.40, 8, ['2', '3', '4'], on ? 1 : 2, 30); hand(c, P.mix(openHalf, P.pinch, seg(t, 0.28, 0.38) - seg(t, 0.5, 0.6)), W * 0.40 + 60, 30, 26); },
    random(c, t, W, H) { const k = Math.floor(t * 3) % 3; shape(c, [4, 3, 5][k], W * 0.2, H * 0.62, 25, RED, [0, 0.39, 1.18][k]); bar(c, W * 0.22, 8, ['Random'], -1, 84); const u = (t * 3) % 1; hand(c, P.mix(openHalf, P.pinch, 1 - seg(u, 0.12, 0.3) + seg(u, 0.85, 1)), W * 0.22 + 82, 30, 26); },
    unfold(c, t, W, H) { const m = seg(t, 0.25, 0.75), x0 = W * 0.34, y0 = H * 0.36; shape(c, 5, W * 0.2, H * 0.34, 20, GREEN); const x = x0 + (W * 0.44) * m, y = y0 + 8 * m; if (m > 0.02) { c.strokeStyle = GREEN; c.lineWidth = 4; c.beginPath(); for (let i = 0; i <= 60; i++) { const u = i / 60, v = Math.sin(u * TAU * 2) * 9 * Math.sin(Math.PI * u) * m; const px = x0 + (x - x0) * u, py = y0 + (y - y0) * u + v; if (i) c.lineTo(px, py); else c.moveTo(px, py); } c.stroke(); } c.fillStyle = '#000'; c.fillRect(x0 - 11, y0 - 7, 22, 14); hand(c, P.mix(openHalf, P.pinch, seg(t, 0.1, 0.2) - seg(t, 0.85, 0.95)), x, y, 28); },
    sculpt(c, t, W, H) { const b = Math.sin(t * TAU) * 0.9, at = 0.55, x0 = 12, x1 = W - 12, y = H * 0.42, A = 26; wave(c, x0, x1, y, A, b, at, GREEN); const v = Math.sin(at * TAU) * 0.55 + b; hand(c, P.pinch, x0 + (x1 - x0) * at, y - v * A, 26); },
    fold(c, t, W, H) { const g = seg(t, 0.2, 0.4) - seg(t, 0.85, 0.97), s = 1 - seg(t, 0.45, 0.75); if (s > 0.03) wave(c, W * 0.5 - (W * 0.5 - 12) * s, W * 0.5 + (W * 0.5 - 12) * s, H * 0.3, 20 * s, 0, 0, GREEN); hand(c, P.mix(P.open, P.fist, g), W * 0.5 - 22 + 10 * g, H * 0.36, 34); },
    fist(c, t, W, H) { const v = Math.sin(t * TAU), x = W * 0.42, y = H * 0.5 - v * 16; c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(W * 0.76, 10, 8, H - 20); c.fillStyle = '#000'; const m = H / 2, L = (H - 20) / 2; c.fillRect(W * 0.76, Math.min(m, m - v * L), 8, Math.abs(v * L)); c.fillRect(W * 0.76 - 6, m - v * L - 2, 20, 4); hand(c, P.fist, x, y, 38); },
    seed(c, t, W, H) { const g = seg(t, 0.05, 0.16) - seg(t, 0.86, 0.95), m = seg(t, 0.22, 0.7), d = 9 + 42 * m, x = W / 2, y = H * 0.38; if (m > 0.05) shape(c, 5, x, y, 32 * m, PINK); hand(c, P.mix(openHalf, P.pinch, g), x - d, y, 26, true); hand(c, P.mix(openHalf, P.pinch, g), x + d, y, 26); },
    voice(c, t, W, H) { const x = W * 0.62, y = H * 0.48, u = (t * 2) % 1, on = t > 0.5; if (on) shape(c, 3, x, y, 30, '#A57BFF'); else { c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 1; c.beginPath(); c.arc(x, y, 30, 0, TAU); c.stroke(); } c.strokeStyle = '#000'; c.lineWidth = 3; if (!on) for (let q = 0; q < 3; q++) { c.globalAlpha = clamp(1.4 - Math.abs(u * 3 - q) , 0.1, 1); c.beginPath(); c.arc(26, y, 14 + q * 13, -0.7, 0.7); c.stroke(); } c.globalAlpha = 1; c.fillStyle = '#000'; c.beginPath(); c.arc(24, y, 7, 0, TAU); c.fill(); },
    done(c, t, W, H) { shape(c, 4, W * 0.24, H * 0.5, 20, RED, 0); shape(c, 3, W * 0.5, H * 0.5, 24, BLUE, t * TAU / 4); shape(c, 5, W * 0.78, H * 0.5, 20, YEL, 0); },
  };

  /* ---------------- steps ---------------- */
  const STEPS = [
    { id: 'take', text: 'Bring your thumb and index finger together: that is a pinch. Use it to take the Kick from the shelf on the left and pull it onto the stage.', mouse: 'Press on the Kick on the left and drag it onto the stage. Pressing the mouse works like a pinch.', touch: 'Drag the Kick from the shelf on the left onto the stage.', ok: (e) => e === 'placed' },
    { id: 'size', text: 'Hold the shape with one hand and pinch next to it with the other. Move your hands apart to make it louder. Turn them to shift the rhythm.', mouse: 'Pull the edge of the shape outwards: louder. Slide along the edge: the rhythm shifts.', touch: 'Put two fingers on a shape and spread them: louder. Twist them: the rhythm shifts.', ok: (e) => e === 'transformed' },
    { id: 'count', text: 'The bar at the top belongs to the shape with the bright ring. Pinch the 3 there: three corners, three hits.', mouse: 'The bar at the top belongs to the shape with the bright ring. Press 3 there or on the keyboard: three corners, three hits.', touch: 'The bar at the top belongs to the shape with the bright ring. Tap 3: three corners, three hits.', ok: (e) => e === 'count' },
    { id: 'random', text: 'Pinch Random at the top for a new loop, as many times as you like. Undo brings the previous one back, Delete removes the shape.', mouse: 'Press Random at the top for a new loop, as many times as you like. Undo brings the previous one back, Delete removes the shape.', touch: 'Tap Random at the top for a new loop, as many times as you like. Undo brings the previous one back, Delete removes the shape.', ok: (e) => e === 'random' },
    { id: 'toggle', text: 'A short pinch on a shape turns its loop off. Another one turns it on.', mouse: 'Click a shape to turn its loop off. Click again to turn it on.', touch: 'Tap a shape to turn its loop off. Tap again to turn it on.', ok: (e) => e === 'toggle' },
    { id: 'voice', text: 'Take My sound from the shelf, then knock on the table or say aaa. Your sound becomes a loop. Edit turns it into separate hits or a long pad.', mouse: 'Take My sound from the shelf, then knock on the table or say aaa. Your sound becomes a loop. Edit turns it into separate hits or a long pad.', ok: (e) => e === 'recorded' },
    { id: 'unfold', text: 'Add the Atmosphere or the Bass. Pull the black tab with the wave, and the shape unfolds.', mouse: 'Add the Atmosphere or the Bass. Click the black tab with the wave, and the shape unfolds.', touch: 'Add the Atmosphere or the Bass. Tap the black tab with the wave, and the shape unfolds.', ok: (e) => e === 'unfold' },
    { id: 'sculpt', text: 'The upper line is the sound itself. Pinch it and pull like a string: the timbre changes. The loop is below, echo and reverb are on the right.', mouse: 'The upper line is the sound itself. Drag it like a string: the timbre changes. The loop is below, echo and reverb are on the right.', touch: 'The upper line is the sound itself. Drag it like a string: the timbre changes. The loop is below, echo and reverb are on the right.', ok: (e) => e === 'sculpted' || e === 'painted' || e === 'tuned' },
    { id: 'fold', text: 'Make a fist and hold it, and the view folds back.', mouse: 'Press Fold or the Esc key.', touch: 'Tap Fold.', ok: (e) => e === 'fold', skip: () => !AR.unfold.active },
    { id: 'fist', text: 'Make a fist over the stage and move it down or up. This is the master filter, like on a DJ mixer.', mouse: null, ok: (e) => e === 'fistmove' },
    { id: 'seed', text: 'Bring two pinches together on an empty spot and pull them apart: a new shape is born. Higher on the screen is brighter, lower is bassier.', mouse: null, ok: (e) => e === 'born' },
  ];

  const H = AR.hints = {
    on: false, i: -1, list: [], state: '', until: 0,
    start(mouse) { this.mouse = mouse; this.list = STEPS.filter((s) => !mouse || s.mouse); this.on = true; this.go(0); },
    stop() { this.on = false; this.i = -1; this.el.hidden = true; },
    bind(el) { this.el = el; this.cv = el.querySelector('canvas'); this.c = this.cv.getContext('2d'); this.txt = el.querySelector('p'); this.num = el.querySelector('output'); this.btn = el.querySelector('button'); },
    go(i) {
      while (i < this.list.length && this.list[i].skip && this.list[i].skip()) i++;
      this.i = i; this.state = ''; this.el.classList.remove('ok');
      if (i >= this.list.length) { this.scene = 'done'; this.txt.textContent = 'Those are all the controls. Go build a track. Hints at the bottom right shows this again.'; this.num.textContent = ''; this.btn.hidden = true; this.until = performance.now() + 9000; this.state = 'end'; }
      else { const s = this.list[i]; this.scene = s.id; this.txt.textContent = !this.mouse ? s.text : AR.coarse && s.touch || s.mouse; this.num.textContent = `${i + 1} of ${this.list.length}`; this.btn.hidden = false; }
      this.el.hidden = false; AR.ui && AR.ui.dirty();
    },
    next() { if (this.state === 'end') this.stop(); else this.go(this.i + 1); },
    event(name) {
      if (!this.on || this.i < 0 || this.i >= this.list.length || this.state) return;
      if (name === 'loaded') { if (this.i === 0) this.go(1); return; }
      if (this.list[this.i].ok(name)) { this.state = 'ok'; this.el.classList.add('ok'); this.txt.textContent = 'Got it!'; this.until = performance.now() + 900; }
      else if (name === 'unfold') { const k = this.list.findIndex((s) => s.id === 'sculpt'); if (k > this.i) { this.back = this.i; this.go(k); } }
    },
    frame(now) {
      if (!this.on || this.el.hidden) return;
      if (this.state === 'ok' && now > this.until) this.go(this.i + 1); else if (this.state === 'end' && now > this.until) { this.stop(); return; }
      const cv = this.cv, r = Math.min(2, window.devicePixelRatio || 1), W = 172, Hh = 104; if (cv.width !== W * r) { cv.width = W * r; cv.height = Hh * r; }
      const c = this.c; c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, W, Hh); if (this.state !== 'ok') SCENES[this.scene](c, AR.calm ? 0.45 : (now / 3400) % 1, W, Hh);
    },
  };
})();
