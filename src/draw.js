/*
  draw.js: draws the scene on a canvas over the black-and-white camera picture.
  Flat coloured shapes, no glow, no shadows: colour and form tell you at once what is playing.
*/
(function () {
  'use strict';
  const AR = window.AR, TAU = Math.PI * 2, E = AR.E;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t;
  AR.font = (size, weight) => `${weight || 500} ${size}px Jost, "Helvetica Neue", Arial, sans-serif`;

  /* Outline of a shape. verts: [{a, k}], a: angle, k: fraction of the radius. */
  function figure(c, x, y, R, o, verts) {
    const P = verts.map((v) => [x + Math.cos(v.a) * R * v.k, y + Math.sin(v.a) * R * v.k]);
    c.beginPath();
    if (o.kind === 'pad') {
      const n = P.length; for (let i = 0; i < n; i++) { const p0 = P[(i + n - 1) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n]; if (!i) c.moveTo(p1[0], p1[1]); c.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]); }
    } else if (P.length === 0) c.arc(x, y, R * 0.16, 0, TAU);
    else if (P.length === 1) {                                 // one hit: a wedge pointing at the moment of the hit
      const a = verts[0].a, w = 0.36 * R, bx = x - Math.cos(a) * R * 0.36, by = y - Math.sin(a) * R * 0.36, nx = -Math.sin(a) * w, ny = Math.cos(a) * w;
      c.moveTo(P[0][0], P[0][1]); c.lineTo(bx + nx, by + ny); c.lineTo(bx - nx, by - ny);
    } else if (P.length === 2) {                               // two hits: a bar
      const dx = P[1][0] - P[0][0], dy = P[1][1] - P[0][1], l = Math.hypot(dx, dy) || 1, w = 0.24 * R, nx = -dy / l * w, ny = dx / l * w;
      c.moveTo(P[0][0] + nx, P[0][1] + ny); c.lineTo(P[1][0] + nx, P[1][1] + ny); c.lineTo(P[1][0] - nx, P[1][1] - ny); c.lineTo(P[0][0] - nx, P[0][1] - ny);
    } else P.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath(); return P;
  }
  function vertsOf(o) { const v = []; for (let i = 0; i < o.S; i++) if (o.steps[i].on) v.push({ i, a: o.angle(i), k: o.reach(o.steps[i].v) }); v.sort((p, q) => p.i - q.i); return v; }
  AR.figure = figure; AR.vertsOf = vertsOf;

  function strip(c, text, x, y, size, bg, fg, align) {          // a label on a solid strip, readable on any background
    size *= AR.stage.T;
    c.font = AR.font(size, 500); const w = c.measureText(text).width, p = size * 0.45, h = size * 1.5, x0 = align === 'left' ? x : align === 'right' ? x - w - 2 * p : x - w / 2 - p;
    const sx = clamp(x0, 6, AR.stage.W - w - 2 * p - 6); c.fillStyle = bg; c.fillRect(sx, y - h / 2, w + 2 * p, h); c.fillStyle = fg; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText(text, sx + p, y + size * 0.05);
  }
  AR.strip = strip;

  function drawObj(c, o, hot, held, pos, playing) {
    const S = AR.stage, R = o.r * o.grow, x = o.x, y = o.y, col = o.info.color, dim = o.leaving ? o.grow : 1, alive = o.on && playing;
    if (R < 2) return; c.save(); c.globalAlpha = dim;
    /* the circle of time */
    c.lineWidth = hot === 'rim' || held ? 4 : 1.5; c.strokeStyle = hot === 'rim' || held ? '#fff' : 'rgba(255,255,255,0.55)'; c.beginPath(); c.arc(x, y, R, 0, TAU); c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.75)'; for (let i = 0; i < o.S; i++) { const a = -Math.PI / 2 + i * TAU / o.S, q = i % 4 === 0 ? 3 : 1.7; c.beginPath(); c.arc(x + Math.cos(a) * R, y + Math.sin(a) * R, q, 0, TAU); c.fill(); }
    /* the shape itself */
    const verts = vertsOf(o), k = 1 + 0.09 * o.pulse; figure(c, x, y, R * k, o, verts); c.lineJoin = 'miter'; c.miterLimit = 6;
    if (o.on && o.ready()) { c.fillStyle = col; c.fill(); if (verts.length > 2) { c.strokeStyle = col; c.lineWidth = R * 0.07; c.stroke(); } } else { c.fillStyle = 'rgba(0,0,0,0.35)'; c.fill(); c.strokeStyle = col; c.lineWidth = 3; c.stroke(); }
    if (hot === 'core') { figure(c, x, y, R * k * 1.0, o, verts); c.strokeStyle = o.kind === 'hat' && o.on ? '#000' : '#fff'; c.lineWidth = 3; c.stroke(); }
    /* corners on the circle and hit flashes */
    if (o.kind !== 'pad') for (const v of verts) {
      const f = o.flash[v.i], px = x + Math.cos(v.a) * R, py = y + Math.sin(v.a) * R, qx = x + Math.cos(v.a) * R * v.k * k, qy = y + Math.sin(v.a) * R * v.k * k;
      if (v.k < 0.93) { c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1; c.beginPath(); c.moveTo(qx, qy); c.lineTo(px, py); c.stroke(); }
      c.fillStyle = '#fff'; c.beginPath(); c.arc(px, py, 4.5 + 6 * f, 0, TAU); c.fill(); if (f > 0.05) { c.strokeStyle = `rgba(255,255,255,${f.toFixed(3)})`; c.lineWidth = 3; c.beginPath(); c.arc(px, py, 8 + 26 * (1 - f), 0, TAU); c.stroke(); }
    }
    /* the playhead */
    const a = -Math.PI / 2 + TAU * ((pos / o.d / o.S) % 1), cx = x + Math.cos(a) * R, cy = y + Math.sin(a) * R; c.globalAlpha = dim * (alive ? 1 : 0.35);
    if (o.kind === 'hat') c.globalCompositeOperation = 'difference'; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, y); c.lineTo(cx, cy); c.stroke(); c.globalCompositeOperation = 'source-over'; c.fillStyle = '#fff'; c.beginPath(); c.arc(cx, cy, 5, 0, TAU); c.fill(); c.globalAlpha = dim;
    c.restore();
  }

  /* waiting for a sound: the disc grows with the level of the microphone */
  AR.recNote = function (c, o, x, y) {
    const r = o.rec, k = AR.stage.R0; c.save(); c.fillStyle = r.state === 'take' ? '#F03A2E' : '#fff'; c.beginPath(); c.arc(x, y, k * (0.18 + 0.6 * r.level), 0, TAU); c.fill(); c.restore();
    strip(c, r.state === 'take' ? 'recording' : r.state === 'wait' ? 'knock or say something' : r.state === 'hush' ? 'quiet, please' : 'allow the microphone', x, y - k - 26 * AR.stage.T, 18, '#fff', '#000');
  };

  function drawHandle(c, o, hot, pull) {                        // a tab with the real wave of this shape
    const h = AR.stage.handleAt(o), C = AR.stage.C, w = (hot ? 78 : 66) * C, q = (hot ? 44 : 36) * C, inv = hot || pull;
    c.save(); c.globalAlpha = o.leaving ? 0 : clamp(o.grow * 1.5 - 0.5, 0, 1); c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); const a = Math.atan2(h.y - o.y, h.x - o.x); c.moveTo(o.x + Math.cos(a) * o.r, o.y + Math.sin(a) * o.r); c.lineTo(h.x, h.y); c.stroke();
    c.fillStyle = inv ? '#fff' : '#000'; c.fillRect(h.x - w / 2, h.y - q / 2, w, q); c.strokeStyle = inv ? '#000' : o.info.color; c.lineWidth = 2.5; c.lineJoin = 'round'; c.beginPath();
    for (let i = 0; i <= 64; i++) { const px = h.x - w / 2 + 7 + (w - 14) * i / 64, py = h.y - o.glance(i * 8) * (q / 2 - 6); if (i) c.lineTo(px, py); else c.moveTo(px, py); } c.stroke(); c.restore();
  }

  function drawString(c, o, p) {                                // the wave is being pulled out of the shape
    const h = AR.stage.handleAt(o), dx = p.x - h.x, dy = p.y - h.y, l = Math.hypot(dx, dy); if (l < 6) return; const nx = -dy / l, ny = dx / l, amp = clamp(l * 0.16, 6, 34);
    c.save(); c.lineWidth = 5; c.lineJoin = 'round'; c.strokeStyle = '#000'; for (const pass of [0, 1]) { c.strokeStyle = pass ? o.info.color : 'rgba(0,0,0,0.7)'; c.lineWidth = pass ? 4 : 10; c.beginPath(); for (let i = 0; i <= 128; i++) { const u = i / 128, w = o.glance(i * 8) * amp * Math.sin(Math.PI * u); const x = h.x + dx * u + nx * w, y = h.y + dy * u + ny * w; if (i) c.lineTo(x, y); else c.moveTo(x, y); } c.stroke(); } c.restore();
  }

  const HOT = { core: 'move', rim: 'edge: size and shift', handle: 'pull out the wave', shelf: 'take' };
  function drawHand(c, h) {
    const s = h.show, near = h.near, g = h.grab, col = g && g.o ? g.o.info.color : '#fff';
    c.save(); c.globalAlpha = h.alpha; c.globalCompositeOperation = 'difference'; c.strokeStyle = 'rgba(255,255,255,0.80)'; c.lineWidth = clamp(h.palm * 0.022, 2, 4); c.lineCap = 'round'; c.beginPath();
    for (const [a, b] of AR.BONES) { c.moveTo(s[a * 3], s[a * 3 + 1]); c.lineTo(s[b * 3], s[b * 3 + 1]); } c.stroke();
    c.fillStyle = '#fff'; for (const i of [4, 8, 12, 16, 20]) { c.beginPath(); c.arc(s[i * 3], s[i * 3 + 1], clamp(h.palm * 0.035, 3, 7), 0, TAU); c.fill(); }
    c.globalCompositeOperation = 'source-over';
    if (!h.fist) {
      const r = h.down ? 13 : lerp(34, 13, near); c.lineWidth = 6; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.beginPath(); c.arc(h.x, h.y, r, 0, TAU); c.stroke(); c.lineWidth = 3; c.strokeStyle = col; c.beginPath(); c.arc(h.x, h.y, r, 0, TAU); c.stroke();
      if (h.down) { c.fillStyle = col; c.beginPath(); c.arc(h.x, h.y, 7, 0, TAU); c.fill(); }
    }
    c.restore();
  }

  function drawPointerNote(c, p) {
    if (p.kind === 'touch') return; const t = p.hot && HOT[p.hot.type]; if (t && !AR.unfold.active) strip(c, t, p.x + (p.kind === 'hand' ? 32 : 18), p.y - (p.kind === 'hand' ? 34 : 20), 16, '#000', '#fff', 'left');
  }

  function drawCounting(c, q) {
    const h = q.hand, r = 46, col = q.o.info.color, side = h.show[27] > q.o.x ? 1 : -1, x = clamp(h.show[27] + side * h.palm * 1.25, r + 8, AR.stage.W - r - 8), y = clamp(h.show[28] - h.palm * 0.5, r + 8, AR.stage.H - r);
    c.save(); c.strokeStyle = col; c.lineWidth = 2; c.setLineDash([2, 8]); c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y); c.lineTo(q.o.x, q.o.y); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#000'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.strokeStyle = col; c.lineWidth = 8; c.beginPath(); c.arc(x, y, r - 4, -Math.PI / 2, -Math.PI / 2 + TAU * q.k); c.stroke();
    c.fillStyle = '#fff'; c.font = AR.font(52, 700); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(q.n, x, y + 3); c.restore();
  }

  function drawFilter(c, h, v) {
    const x = h.lm[27] + (h.lm[27] > AR.stage.W * 0.75 ? -1 : 1) * h.palm * 1.25, y0 = h.djY, L = 0.26 * AR.stage.H; c.save();
    c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(x - 13, y0 - L - 6, 26, 2 * L + 12); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(x - 5, y0 - L, 10, 2 * L); c.fillStyle = '#fff'; c.fillRect(x - 5, Math.min(y0, y0 - v * L), 10, Math.abs(v * L)); c.fillRect(x - 13, y0 - v * L - 3, 26, 6); c.restore();
    strip(c, Math.abs(v) < 0.06 ? 'master filter' : v < 0 ? 'darker' : 'thinner', x, y0 - v * L + (v < 0 ? 26 : -26), 16, '#000', '#fff');
  }

  function drawSeed(c, s) {
    c.save(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.setLineDash([6, 8]); c.beginPath(); c.moveTo(s.a.x, s.a.y); c.lineTo(s.b.x, s.b.y); c.stroke(); c.setLineDash([]); if (!s.o) { c.lineWidth = 3; c.beginPath(); c.arc(s.x || 0, s.y || 0, Math.max(8, s.r || 0), 0, TAU); c.stroke(); } c.restore();
    if (!s.o) strip(c, 'move your hands apart', s.x, s.y + 40, 16, '#000', '#fff');
  }

  AR.draw = function (c, now) {
    const S = AR.stage, U = AR.unfold, pos = AR.audio.position(), playing = AR.audio.clock.playing; c.clearRect(0, 0, S.W, S.H);
    const hot = new Map(), pulled = new Set(), held = new Set();
    for (const p of S.pointers) { if (p.hot && p.hot.o) hot.set(p.hot.o, p.hot.type); if (p.grab && p.grab.o) { held.add(p.grab.o); if (p.grab.mode === 'string') pulled.add(p.grab.o); } }
    const under = U.active ? 1 - 0.8 * clamp(U.t, 0, 1) : 1; c.save(); c.globalAlpha = under;
    if (under > 0.99) for (const o of S.objects) if (o.ready()) drawHandle(c, o, hot.get(o) === 'handle', pulled.has(o));
    for (const o of S.objects) { if (under <= 0.99) { c.save(); c.globalAlpha = under * 0.6; const v = vertsOf(o); figure(c, o.x, o.y, o.r, o, v); c.fillStyle = o.info.color; c.fill(); c.restore(); } else drawObj(c, o, hot.get(o), held.has(o), pos, playing); }
    c.restore();
    if (under > 0.99) for (const o of S.objects) if (!o.leaving) {
      const y = o.y + o.r + 20 * S.C; strip(c, o.info.name, o.x, y, 16, 'rgba(0,0,0,0.72)', '#fff'); if (o.rec) AR.recNote(c, o, o.x, o.y); else if (o.noteT > 0) { c.save(); c.globalAlpha = clamp(o.noteT * 3, 0, 1); strip(c, o.note, o.x, o.y - o.r - 26, 18, '#fff', '#000'); c.restore(); }
    }
    if (S.seed) drawSeed(c, S.seed);
    U.draw(c);
    for (const p of S.pointers) if (p.grab && p.grab.mode === 'string') drawString(c, p.grab.o, p);
    for (const h of AR.hands.list) if (h.alive) drawHand(c, h);
    for (const p of S.pointers) if (!p.down && !(S.counting && S.counting.hand === p)) drawPointerNote(c, p);
    if (S.counting) drawCounting(c, S.counting);
    if (S.djHand && S.djHand.alive) drawFilter(c, S.djHand, S.dj);
    if (U.active && U.closing > 0 && U.closer) { const h = U.closer, x = h.show[27], y = h.show[28] - h.palm * 0.9; c.save(); c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 12; c.beginPath(); c.arc(x, y, 30, 0, TAU); c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 7; c.beginPath(); c.arc(x, y, 30, -Math.PI / 2, -Math.PI / 2 + TAU * U.closing); c.stroke(); c.restore(); strip(c, 'folding', x, y - 50, 16, '#000', '#fff'); }
  };
})();
