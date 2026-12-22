/*
  unfold.js: the unfolded view of a shape.

  The same loop on two time scales:
    top     one wave period, thousandths of a second. This is the timbre.
    bottom  one turn of the loop, seconds. This is rhythm, notes or volume.
  Both lines can be sculpted with a pinch, one hand or two at once.
*/
(function () {
  'use strict';
  const AR = window.AR, E = AR.E, N = E.WAVE_N;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  const U = AR.unfold = {
    active: false, o: null, t: 0, morph: null, dirty: false, drone: false, wide: 0.045, closing: 0, lastBeat: -1, opened: 0, edits: 0,

    layout() {
      const { W, H } = AR.stage, x0 = Math.round(W * 0.145), x1 = Math.round(W * 0.855);
      this.wave = { x0, x1, y0: H * 0.115, y1: H * 0.515 }; this.loop = { x0, x1, y0: H * 0.60, y1: H * 0.815 };
      this.mid = (this.wave.y0 + this.wave.y1) / 2; this.amp = (this.wave.y1 - this.wave.y0) / 2 - 12;
    },
    start(o) {
      if ((this.active && this.o) || !o.ready()) return; this.layout(); this.o = o; this.active = true; this.t = 0; this.closing = 0; this.opened = performance.now(); this.edits = 0; this.from = AR.stage.handleAt(o);
      AR.stage.last = o; AR.audio.focus(o.id); AR.ui.setMode('unfold', o); AR.stage.emit('unfold', o);
    },
    close() {
      if (!this.active || this.leaving) return; this.leaving = true; this.setDrone(false); AR.audio.focus(null); AR.ui.setMode('stage'); AR.stage.emit('fold', this.o);
      for (const p of AR.stage.pointers) if (p.grab && p.grab.mode === 'unfold') p.grab = { mode: 'free' };
    },

    pick(x, y) {
      const a = this.wave, b = this.loop;
      if (!this.active || this.leaving || !a) return null;
      if (x > a.x0 - 24 && x < a.x1 + 24 && y > a.y0 - 24 && y < a.y1 + 24) return { type: 'wave' };
      if (x > b.x0 - 10 && x < b.x1 + 10 && y > b.y0 - 18 && y < b.y1 + 34) return { type: 'loop' };
      return null;
    },
    down(p, hit) {
      const g = p.grab = { mode: 'unfold', part: hit ? hit.type : null };
      if (g.part === 'loop') { const c = this.cell(p); g.col = c.col; g.was = Object.assign({}, this.step(c.col)); g.last = null; }
    },
    move(p, g) {
      if (g.part === 'wave') this.sculpt(p, g); else if (g.part === 'loop') this.paint(p, g);
    },
    up(p, g, quick) {
      if (g.part === 'loop' && quick) {                        // a short pinch on the same note: remove it
        const s = this.step(g.col), same = this.o.tonal() ? this.row(g.was.v) === this.row(s.v) : true;
        if (g.was.on && same && this.o.kind !== 'pad') { s.on = false; s.v = g.was.v; this.o.pushSteps(); }
      }
      if (g.part) AR.stage.emit(g.part === 'wave' ? 'sculpted' : 'painted', this.o);
    },

    /* ---------------- wave ---------------- */
    sculpt(p, g) {
      const a = this.wave, u = clamp((p.x - a.x0) / (a.x1 - a.x0), 0, 0.9999), v0 = clamp((this.mid - p.y) / this.amp, -1, 1), v = this.o.kind === 'voice' ? Math.abs(v0) : v0, w = this.o.wave, low = this.o.kind === 'voice' ? 0 : -1; this.morph = null;
      if (g.u === undefined) { g.u = u; g.v = w[Math.floor(u * N)]; }
      g.v += (v - g.v) * 0.45;                                 // the line eases towards the fingers
      const steps = Math.max(1, Math.ceil(Math.abs(u - g.u) * N / 3)), R = Math.round(this.wide * N * 2.6);
      for (let s = 1; s <= steps; s++) {
        const c = lerp(g.u, u, s / steps) * N, i0 = Math.floor(c) % N, d = g.v - w[i0]; if (Math.abs(d) < 1e-4) continue;
        for (let k = -R; k <= R; k++) { const i = ((i0 + k) % N + N) % N, z = 1 - (k / R) * (k / R); w[i] = clamp(w[i] + d * z * z, low, 1); }   // a bell with no kinks at the edges
      }
      g.u = u; this.dirty = true; this.edits++;
    },
    shape(name) {
      const o = this.o; if (!o) return; let to;
      if (name === 'reverse') { o.setSample(Float32Array.from(o.sample).reverse(), o.base); AR.audio.hit(o.id, 0.5); AR.stage.emit('sculpted', o); return; }
      if (name === 'smooth') { to = new Float32Array(N); const R = 22; for (let i = 0; i < N; i++) { let s = 0, q = 0; for (let k = -R; k <= R; k++) { const c = 1 + Math.cos(Math.PI * k / (R + 1)); s += c * o.wave[((i + k) % N + N) % N]; q += c; } to[i] = s / q; } }
      else to = name === 'reset' ? E.defaultWave(o.kind) : E.SHAPES[name]();
      this.morph = { from: Float32Array.from(o.wave), to, t: 0 }; AR.stage.emit('sculpted', o);
    },

    /* ---------------- loop ---------------- */
    row(v) { const r = this.o.rows(); return Math.round(v * (r - 1)); },
    step(col) { const o = this.o, S = o.S; return o.steps[(((col - o.rotSteps()) % S) + S) % S]; },
    cell(p) {
      const b = this.loop, o = this.o, col = clamp(Math.floor((p.x - b.x0) / (b.x1 - b.x0) * o.S), 0, o.S - 1); let v = (b.y1 - p.y) / (b.y1 - b.y0);
      if (o.tonal()) { const r = o.rows(); return { col, v: clamp(Math.floor(v * r), 0, r - 1) / (r - 1), out: v < -0.06 }; }
      return { col, v: clamp(v, 0, 1), out: v < 0.05 };
    },
    paint(p, g) {
      const o = this.o, c = this.cell(p), last = g.last || c; let changed = false;
      const a = Math.min(last.col, c.col), b = Math.max(last.col, c.col);
      for (let k = a; k <= b; k++) {
        const s = this.step(k), t = c.col === last.col ? 1 : (k - last.col) / (c.col - last.col); let v = lerp(last.v, c.v, t); if (o.tonal()) { const r = o.rows() - 1; v = Math.round(v * r) / r; }
        const on = o.kind === 'pad' ? true : !c.out; if (o.kind === 'pad') v = clamp(v, 0, 1); if (on === s.on && Math.abs(s.v - v) < 0.012) continue;
        s.on = on; if (on) s.v = v; changed = true;
      }
      if (changed) { o.n = 0; o.pushSteps(); this.edits++; if (o.tonal() && !c.out && (!g.last || g.last.v !== c.v || g.last.col !== c.col)) AR.audio.hit(o.id, c.v); }
      g.last = c;
    },

    /* ---------------- every frame ---------------- */
    setDrone(on) { if (on !== this.drone && this.o) { this.drone = on; AR.audio.drone(this.o.id, on); } },
    fist(h, now) {
      if (!this.active || this.leaving) return; if (!h) { this.closing = 0; return; }
      this.closing = clamp((now - Math.max(h.fistSince, this.opened + 700)) / 600, 0, 1); this.closer = h; if (this.closing >= 1) { this.closing = 0; this.close(); }
    },
    frame(now, dt) {
      if (!this.active) return; const o = this.o;
      if (this.leaving) { this.t -= dt / 0.20; if (this.t <= 0) { this.active = false; this.leaving = false; this.o = null; this.t = 0; } return; }
      if (o.leaving) { this.close(); return; }
      this.t = Math.min(1, this.t + dt / 0.38);
      if (this.morph) { const m = this.morph; m.t = Math.min(1, m.t + dt / 0.22); const k = ease(m.t); for (let i = 0; i < N; i++) o.wave[i] = lerp(m.from[i], m.to[i], k); this.dirty = true; if (m.t >= 1) this.morph = null; }
      if (this.dirty) { o.pushWave(); this.dirty = false; }
      const busy = AR.stage.pointers.some((p) => p.down && p.grab && p.grab.part === 'wave');
      if ((o.tonal() && o.kind !== 'voice') || o.kind === 'pad') this.setDrone(busy);
      else if (busy) { const b = Math.floor(AR.audio.position() / 2); if (b !== this.lastBeat) { this.lastBeat = b; if (o.kind !== 'voice' || b % 2 === 0) AR.audio.hit(o.id, o.kind === 'voice' ? 0.5 : 1); } }
    },

    /* ---------------- drawing ---------------- */
    draw(c) {
      if (!this.active) return; const o = this.o, { W, H, T } = AR.stage, own = o.kind === 'voice', k = ease(clamp(this.t, 0, 1)), a = this.wave, b = this.loop, col = o.info.color;
      this.from = AR.stage.handleAt(o);
      /* black band: wave, white band: loop */
      c.save(); c.globalAlpha = k; c.fillStyle = 'rgba(0,0,0,0.80)'; c.fillRect(0, a.y0 - H * 0.03, W * k, a.y1 - a.y0 + H * 0.055); c.fillStyle = 'rgba(255,255,255,0.93)'; c.fillRect(W * (1 - k), b.y0 - H * 0.05, W, b.y1 - b.y0 + H * 0.075); c.restore();

      /* wave */
      const X = (u) => lerp(this.from.x + (u - 0.5) * 50, a.x0 + u * (a.x1 - a.x0), k), Y = (v) => lerp(this.from.y - v * 12, this.mid - v * this.amp, k);
      c.save(); c.globalAlpha = k; c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 1; c.beginPath(); c.moveTo(a.x0 - W * 0.015, this.mid); c.lineTo(a.x1 + W * 0.015, this.mid);
      for (let q = 0; q <= 4; q++) { const x = a.x0 + (a.x1 - a.x0) * q / 4; c.moveTo(x, a.y0); c.lineTo(x, a.y1); } c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.34)'; c.lineWidth = 2; c.beginPath();
      if (!own) for (const s of [-1, 1]) { let first = true; for (let i = 0; i <= 128; i++) { const u = i / 128 + s, x = a.x0 + u * (a.x1 - a.x0); if (u < -0.022 || u > 1.022) continue; const y = this.mid - o.wave[(i * 4) % N] * this.amp; if (first) c.moveTo(x, y); else c.lineTo(x, y); first = false; } } c.stroke(); c.restore();
      if (own) { c.fillStyle = col; const bw = (a.x1 - a.x0) / 256 * k; for (let i = 0; i < 256; i++) { const j = i * 2, h = Math.max(1, o.look[j] * Math.abs(o.wave[j]) * this.amp * k); c.globalAlpha = 0.85; c.fillRect(X(i / 256), Y(0) - h, Math.max(1, bw * 0.7), h * 2); } c.globalAlpha = 1; }   // the recording itself, the line above it is its loudness
      c.save(); c.lineJoin = 'round'; c.lineCap = 'round'; c.strokeStyle = own ? '#fff' : col; c.lineWidth = own ? 3 : lerp(3, 6, k) * (T < 0.8 ? 0.7 : 1); c.beginPath(); for (let i = 0; i <= N; i += 2) { const x = X(i / N), y = Y(o.wave[i % N]); if (i) c.lineTo(x, y); else c.moveTo(x, y); } c.stroke();
      for (const p of AR.stage.pointers) if (p.down && p.grab && p.grab.part === 'wave') { const u = clamp((p.x - a.x0) / (a.x1 - a.x0), 0, 0.999), w = this.wide * N * 1.5, i0 = Math.floor(u * N); c.strokeStyle = '#fff'; c.lineWidth = 9; c.beginPath(); for (let i = Math.max(0, i0 - w); i <= Math.min(N, i0 + w); i += 2) { const j = Math.floor(i), x = X(j / N), y = Y(o.wave[j % N]); if (i === Math.max(0, i0 - w)) c.moveTo(x, y); else c.lineTo(x, y); } c.stroke(); }
      c.restore();

      /* harmonics: bars on the right, decibel scale */
      c.save(); c.globalAlpha = k; const hx = a.x1 + W * 0.022, hw = W * 0.10, rows = 16, rh = (a.y1 - a.y0) / rows;
      c.font = AR.font(13 * T, 500); c.fillStyle = '#fff'; c.textBaseline = 'alphabetic';
      if (!own) for (let i = 0; i < rows; i++) { const db = 20 * Math.log10(o.harm[i] + 1e-6), q = clamp((db + 54) / 54, 0, 1); c.fillStyle = 'rgba(255,255,255,0.16)'; c.fillRect(hx, a.y0 + i * rh + rh * 0.42, hw, 1); c.fillStyle = col; c.fillRect(hx, a.y0 + i * rh + rh * 0.16, hw * q, rh * 0.62); }
      c.restore();

      /* loop */
      c.save(); c.globalAlpha = k; const S = o.S, cw = (b.x1 - b.x0) / S, bh = b.y1 - b.y0, ink = o.kind === 'hat' ? '#000' : col;
      c.fillStyle = 'rgba(0,0,0,0.07)'; for (let i = 0; i < S; i += (S === 8 ? 4 : 8)) c.fillRect(b.x0 + i * cw, b.y0, cw * (S === 8 ? 2 : 4), bh);
      c.strokeStyle = 'rgba(0,0,0,0.22)'; c.lineWidth = 1; c.beginPath(); for (let i = 0; i <= S; i++) { const x = Math.round(b.x0 + i * cw) + 0.5; c.moveTo(x, b.y0); c.lineTo(x, b.y1); } c.moveTo(b.x0, b.y1); c.lineTo(b.x1, b.y1); c.stroke();
      const pos = AR.audio.position() / o.d % S;
      if (o.kind === 'pad') { c.fillStyle = ink; c.beginPath(); c.moveTo(b.x0, b.y1); for (let i = 0; i <= S; i++) c.lineTo(b.x0 + i * cw, b.y1 - this.step(i % S).v * bh); c.lineTo(b.x1, b.y1); c.fill(); }
      else for (let i = 0; i < S; i++) {
        const s = this.step(i); if (!s.on) continue; const lit = Math.floor(pos) === i && AR.audio.clock.playing, x = b.x0 + i * cw; c.fillStyle = lit ? '#000' : ink;
        if (o.tonal()) { const r = o.rows(), h = bh / r, y = b.y1 - (this.row(s.v) + 1) * h; c.fillRect(x + 3, y, cw - 6, Math.max(6, h - 2)); } else c.fillRect(x + 3, b.y1 - Math.max(0.05, s.v) * bh, cw - 6, Math.max(0.05, s.v) * bh);
      }
      if (AR.audio.clock.playing) { c.fillStyle = '#000'; c.fillRect(b.x0 + pos * cw - 1.5, b.y0 - 8, 3, bh + 16); }
      c.restore();

      /* labels */
      c.save(); c.globalAlpha = k; c.textBaseline = 'alphabetic'; const f0 = { kick: 47, snare: 182 }[o.kind], ch = E.MOODS[AR.audio.mood].chords[0], hz = f0 || (o.kind === 'bass' ? E.mtof(ch.bass + 12) : o.kind === 'hat' ? 0 : E.mtof(ch.bass + 24));
      c.fillStyle = '#fff'; c.font = AR.font(17 * T, 600); const t1 = own ? 'Your recording' : 'Wave: one period'; c.fillText(t1, a.x0, a.y0 - 8); const w1 = c.measureText(t1).width; c.font = AR.font(15 * T, 400); c.fillStyle = 'rgba(255,255,255,0.8)'; if (own) c.fillText(AR.fmt.n(o.sample.length / AR.audio.ctx.sampleRate, 1) + ' s' + (o.base === null ? '' : ', tuned to the harmony'), a.x0 + w1 + 14, a.y0 - 8); else if (hz) c.fillText(AR.fmt.n(1000 / hz, 1) + ' ms at ' + Math.round(hz) + ' Hz', a.x0 + w1 + 14, a.y0 - 8); if (!own && T >= 0.8) c.fillText('Harmonics', hx, a.y0 - 8); if (o.rec) AR.recNote(c, o, W / 2, this.mid);
      c.fillStyle = '#000'; c.font = AR.font(17 * T, 600); const t2 = o.kind === 'pad' ? 'Loop: volume around the circle' : o.tonal() ? 'Loop: notes' : 'Loop: hits'; c.fillText(t2, b.x0, b.y0 - (T < 0.8 ? 5 : 11)); const w2 = c.measureText(t2).width; c.font = AR.font(15 * T, 400); const bars = S * o.d / 16;
      c.fillText((bars === 0.5 ? 'half a bar' : bars === 1 ? 'one bar' : '2 bars') + ', ' + AR.fmt.n(S * o.d * 15 / AR.audio.bpm, 1) + ' s', b.x0 + w2 + 14, b.y0 - (T < 0.8 ? 5 : 11)); c.restore();
    },
  };
})();
