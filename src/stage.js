/*
  stage.js: shapes on the stage and everything you can do with them.

  The rules are simple and the same for every shape:
    circle          one turn of the loop, the playhead runs clockwise
    corners         hits or notes; angle on the circle = moment in time
    size            volume, amplitude ~ radius^1.5
    rotation        rhythm shift, one step = 1/S of a turn
    left / right    pan
    up / down       brightness, that is the low-pass filter cutoff
    wave            timbre: one period of the sound
*/
(function () {
  'use strict';
  const AR = window.AR, E = AR.E, TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const wrap = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };

  const INFO = AR.INFO = {
    kick:  { name: 'Kick',     color: '#F03A2E', n: 4, rot: 0 },
    snare: { name: 'Snare',     color: '#FFC61A', n: 2, rot: 4 },
    hat:   { name: 'Hat',       color: '#FFFFFF', n: 4, rot: 0 },
    bass:  { name: 'Bass',       color: '#3F7BFF', n: 3, rot: 0 },
    keys:  { name: 'Melody',   color: '#1FBF7A', n: 5, rot: 0 },
    pad:   { name: 'Atmosphere', color: '#FF9FC2', n: 0, rot: 0 },
    voice: { name: 'My sound', color: '#A57BFF', n: 3, rot: 0 },          // recorded from the microphone, see mic.js
  };
  AR.ORDER = ['hat', 'pad', 'keys', 'snare', 'bass', 'kick', 'voice'];                // the shelf from top to bottom: from high sounds to low ones

  /* n corners, n hits. Hits are spread over the grid as evenly as possible (Euclidean rhythms). */
  const PATTERN = {
    16: { 1: [0], 2: [0, 8], 3: [0, 6, 12], 4: [0, 4, 8, 12], 5: [0, 3, 6, 9, 12] },
    8:  { 1: [0], 2: [0, 4], 3: [0, 3, 6], 4: [0, 2, 4, 6], 5: [0, 2, 3, 5, 6] },
  };
  /* Default pitch for every step: in degrees, 0 = the lowest. */
  const CONTOUR = {
    bass: [0, 0, 4, 0, 4, 0, 4, 0, 0, 0, 4, 3, 2, 0, 4, 2].map((x) => x / (E.BASS_ROWS - 1)),
    voice: new Array(16).fill(0.5),                                          // the middle row: the sound as it was recorded
    keys: [8, 8, 7, 7, 6, 6, 6, 5, 5, 5, 4, 5, 4, 4, 6, 7].map((x) => x / (E.KEYS_ROWS - 1)),
  };

  /* Chances of a hit at every step for a random rhythm, and how many hits are sensible. */
  const DICE = {
    kick:  { p: [1, .02, .12, .16, .6, .02, .3, .2, .62, .04, .38, .1, .5, .05, .22, .12], min: 3, max: 6 },
    snare: { p: [.02, .04, .1, .08, .96, .04, .06, .22, .04, .2, .1, .06, .96, .06, .14, .2], min: 2, max: 5, v: (c, r) => (c % 8 === 4 ? 1 : 0.25 + 0.3 * r) },
    hat:   { p: [.7, .35, .92, .4, .7, .35, .92, .45], min: 3, max: 8, v: (c, r) => (c % 4 === 2 ? 1 : 0.25 + 0.45 * r) },
    bass:  { p: [.96, .05, .15, .5, .1, .08, .6, .1, .45, .1, .45, .25, .2, .08, .45, .12], min: 3, max: 7 },
    keys:  { p: [.8, .3, .5, .5, .4, .3, .6, .3, .7, .3, .5, .5, .4, .3, .55, .25], min: 5, max: 10 },
    voice: { p: [.55, .12, .22, .4, .3, .1, .45, .15, .35, .12, .45, .2, .4, .12, .35, .15], min: 2, max: 6 },
  };

  AR.SLOT0 = 0.115; AR.SLOTH = 0.108;                                        // where shapes stand on the shelf, as fractions of the screen height

  let nextId = 1;
  class Obj {
    constructor(kind, x, y) {
      const K = E.KINDS[kind];
      this.id = nextId++; this.kind = kind; this.flow = kind === 'pad'; this.S = K.S; this.d = K.d; this.info = INFO[kind];
      this.x = x; this.y = y; this.size = 1; this.rot = INFO[kind].rot * TAU / K.S; this.on = true; this.n = 0;
      this.steps = Array.from({ length: K.S }, (_, i) => ({ on: false, v: kind === 'hat' ? (i % 4 === 2 ? 1 : 0.5) : CONTOUR[kind] ? CONTOUR[kind][i] : 1 }));
      this.wave = E.defaultWave(kind); this.waveEdited = false;
      this.other = null; this.resetSound();
      this.pulse = 0; this.flash = new Float32Array(16); this.grow = 0; this.dim = 0; this.leaving = false; this.note = ''; this.noteT = 0; this.sent = {};
      this.setCount(INFO[kind].n, true);
    }
    get r() { return S.R0 * this.size; }
    stepAngle() { return TAU / this.S; }
    rotSteps() { return ((Math.round(this.rot / this.stepAngle()) % this.S) + this.S) % this.S; }
    /* where on the circle step i */
    angle(i) { return -Math.PI / 2 + i * this.stepAngle() + this.rot; }
    /* flow: a continuous sound whose outline is its volume; otherwise separate hits */
    tonal() { return this.kind === 'bass' || this.kind === 'keys' || (this.kind === 'voice' && !this.flow); }
    rows() { return this.kind === 'bass' ? E.BASS_ROWS : this.kind === 'keys' ? E.KEYS_ROWS : this.kind === 'voice' ? E.VOICE_ROWS : 0; }
    /* how far a corner is from the centre, as a fraction of the radius */
    reach(v) { return this.flow ? 0.46 + 0.54 * v : this.tonal() ? 0.42 + 0.58 * v : 0.58 + 0.42 * v; }

    setCount(n, quiet) {
      this.n = n;
      if (this.flow) {
        const at = n ? PATTERN[this.S][n] : null;
        this.steps.forEach((s, i) => {
          s.on = true; if (!at) { s.v = 1; return; }
          let best = 1; for (let k = 0; k < at.length; k++) { const a = at[k], gap = ((at[(k + 1) % at.length] - a + this.S - 1) % this.S) + 1, d = ((i - a) % this.S + this.S) % this.S; if (d < gap) best = Math.min(d, gap - d) / (gap / 2); }
          const c = Math.cos(best * Math.PI / 2); s.v = 0.30 + 0.70 * c * c;
        });
      } else { const at = PATTERN[this.S][n] || []; this.steps.forEach((s, i) => { s.on = at.includes(i); }); }
      if (!quiet) { this.pulse = 1; this.pushSteps(); }
    }
    countOn() { return this.steps.filter((s) => s.on).length; }
    stepArray() { const a = new Array(16).fill(-1); this.steps.forEach((s, i) => { a[i] = s.on ? s.v : -1; }); return a; }
    pushSteps() { AR.audio.set(this.id, { steps: this.stepArray() }); }
    pushWave() { AR.audio.wave(this); this.waveEdited = true; }
    ready() { return this.kind !== 'voice' || !!this.sample; }
    setSample(buf, base) {
      this.sample = buf; this.base = base === undefined ? null : base; this.b64 = null; AR.audio.sample(this);
      const n = E.WAVE_N, k = buf.length / n; this.look = new Float32Array(n);                // outline of the recording for drawing
      for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.floor(i * k); j < (i + 1) * k; j++) m = Math.max(m, Math.abs(buf[j] || 0)); this.look[i] = m; }
    }
    /* what to draw on the tab: the wave itself or the recording */
    glance(i) { const q = i % E.WAVE_N; return this.kind === 'voice' ? (this.look ? this.look[q] * Math.abs(this.wave[q]) * ((i >> 3) & 1 ? 1 : -1) : 0) : this.wave[q]; }
    packSample() {                                             // 16 bits per sample, for saving
      if (this.b64) return this.b64; const a = Int16Array.from(this.sample, (v) => Math.round(clamp(v, -1, 1) * 32767)), u = new Uint8Array(a.buffer); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return (this.b64 = btoa(s));
    }

    gain() { return Math.pow(this.size, 1.5); }
    pan() { return clamp((this.x - S.W / 2) / (0.42 * S.W), -1, 1) * 0.85; }
    cut() { return 1 - clamp((this.y - 0.13 * S.H) / (0.72 * S.H), 0, 1); }
    params() {
      const p = { gain: this.gain(), pan: this.pan(), cut: this.cut(), rot: this.rotSteps(), on: this.on ? 1 : 0, echo: this.fx.echo, verb: this.fx.verb, drive: this.fx.drive };
      if (this.kind === 'voice') Object.assign(p, { a: this.a, b: this.b, pitch: this.pitch, soft: this.soft, flow: this.flow ? 1 : 0 }); return p;
    }

    /* effects run from 0 to 1; start, end, semitones and softness are for the own recording only */
    resetSound() {
      const K = E.KINDS[this.kind], cloud = this.kind === 'voice' && this.flow;
      this.fx = cloud ? { echo: 0.35, verb: 0.72, drive: 0 } : { echo: Math.sqrt(K.dly / 1.1), verb: Math.sqrt(K.rev / 1.1), drive: 0 };
      this.a = 0; this.b = 1; this.pitch = 0; this.soft = cloud ? 0.55 : 0.15;
    }

    /* Own recording: separate hits or a continuous atmosphere. Each mode remembers its own loop and settings. */
    setFlow(on) {
      if (this.kind !== 'voice' || this.flow === on) return; const was = this.mode(), to = this.other; this.other = was; this.flow = on;
      if (to) this.setMode(to); else { const { a, b, pitch } = this; this.resetSound(); Object.assign(this, { a, b, pitch }); this.setCount(0, true); }
      this.pulse = 1; AR.audio.set(this.id, Object.assign({ steps: this.stepArray() }, this.params()));
    }
    mode() { return { steps: this.steps.map((s) => [s.on ? 1 : 0, +s.v.toFixed(3)]), n: this.n, fx: Object.assign({}, this.fx), soft: this.soft }; }
    setMode(m) { m.steps.forEach((s, i) => { if (this.steps[i]) { this.steps[i].on = !!s[0]; this.steps[i].v = s[1]; } }); this.n = m.n; this.fx = Object.assign({}, m.fx); this.soft = m.soft; }

    /* A random loop that still makes sense: strong beats are likelier than weak ones, a melody walks
       in small steps and repeats its first half with a new ending. what: rhythm, notes or both. */
    randomize(what) {
      const R = Math.random, S0 = this.S, at = (c) => this.steps[(((c - this.rotSteps()) % S0) + S0) % S0], before = this.stepArray().join();
      for (let tries = 0; tries < 12; tries++) {
        if (this.flow) {
          if (R() < 0.45) this.setCount(1 + Math.floor(R() * 5), true);
          else { const a = [0, 1, 2, 3].map(() => 0.25 + 0.75 * R()); this.steps.forEach((s, i) => { const q = i / S0 * 4, k = Math.floor(q), f = (1 - Math.cos((q - k) * Math.PI)) / 2; s.on = true; s.v = a[k] + (a[(k + 1) % 4] - a[k]) * f; }); this.n = -1; }
        } else {
          if (what !== 'notes') {
            const D = DICE[this.kind]; let on = [];
            for (let q = 0; q < 40; q++) { on = D.p.map((p) => R() < p); if (this.kind === 'keys' && R() < 0.65) for (let i = 0; i < 6; i++) on[8 + i] = on[i]; const n = on.filter(Boolean).length; if (n >= D.min && n <= D.max) break; }
            on.forEach((v, c) => { const s = at(c); s.on = v; if (!this.tonal()) s.v = D.v ? D.v(c, R()) : 1; }); this.n = -1;
          }
          if (this.tonal() && (what !== 'rhythm')) {
            const top = this.rows() - 1, cols = []; for (let c = 0; c < S0; c++) if (at(c).on) cols.push(c); let r = this.kind === 'keys' ? 3 + Math.floor(R() * 5) : top / 2;
            const line = cols.map((c, i) => { if (this.kind === 'bass') return !i || c === 8 ? 0 : [0, 0, 4, 4, 2, 2, 3, 1][Math.floor(R() * 8)]; if (i) r += [-2, -1, -1, 1, 1, 2, r > top / 2 ? -3 : 3][Math.floor(R() * 7)]; return (r = clamp(Math.round(r), 0, top)); });
            if (this.kind !== 'bass' && cols.length > 4) for (let i = Math.ceil(cols.length / 2), k = 0; i < cols.length - 1; i++, k++) line[i] = line[k];
            cols.forEach((c, i) => { at(c).v = line[i] / top; });
          }
        }
        if (this.stepArray().join() !== before) break;
      }
      this.pulse = 1; this.pushSteps();
    }
    say(text) { this.note = text; this.noteT = 1.6; }
  }

  /* numbers for people */
  const fmt = AR.fmt = {
    n: (x, d) => x.toFixed(d).replace('-', '−'),
    db: (g) => { const v = 20 * Math.log10(g); return (v > 0.05 ? '+' : '') + fmt.n(Math.abs(v) < 0.05 ? 0 : v, 1) + ' dB'; },
    hz: (f) => (f >= 1000 ? fmt.n(f / 1000, 1) + ' kHz' : Math.round(f) + ' Hz'),
    pan: (p) => (Math.abs(p) < 0.05 ? 'centre' : (p < 0 ? 'left' : 'right') + ' ' + Math.round(Math.abs(p) * 100) + '%'),
    cut: (o) => { const c = E.KINDS[o.kind].cut; return fmt.hz(c[0] * Math.pow(c[1] / c[0], o.cut())); },
    hits: (n) => n + (n === 1 ? ' hit' : ' hits'),
    shift: (o) => { const k = o.rotSteps(); return k === 0 ? 'no shift' : 'shift ' + k + ' of ' + o.S; },
  };

  const S = AR.stage = {
    W: 1280, H: 720, R0: 90, SHELF: 150, T: 1, C: 1, objects: [], pointers: [], hover: new Map(), seed: null, dj: 0, djHand: null, last: null, onEvent: null,

    resize(W, H) {
      const kx = W / this.W, ky = H / this.H; for (const o of this.objects) { o.x *= kx; o.y *= ky; }
      this.W = W; this.H = H; const small = H < 500; this.C = small ? 0.72 : 1; this.T = small ? 0.76 : clamp(W / 1440, 0.9, 1.4); this.R0 = small ? clamp(H * 0.125, 38, 52) : clamp(Math.min(W * 0.075, H * 0.125), 52, 150); this.SHELF = small ? 108 : clamp(W * 0.105, 112, 168);
    },
    emit(name, data) { if (this.onEvent) this.onEvent(name, data); },

    create(kind, x, y) {
      const o = new Obj(kind, x, y); this.objects.push(o); this.last = o; AR.audio.add(o, Object.assign({ steps: o.stepArray() }, o.params())); this.emit('create', o); if (kind === 'voice') AR.mic.listen(o); return o;
    },
    remove(o) { if (o.leaving) return; o.leaving = true; AR.mic.cancel(o); AR.audio.remove(o.id); if (this.last === o) this.last = null; if (AR.unfold.o === o) AR.unfold.close(); this.emit('remove', o); },
    /* Delete on request: the same as remove, but it can be taken back. */
    discard(o) { if (!o || o.leaving) return; const q = o.ready() ? this.pack(o) : null, name = o.info.name; this.remove(o); if (q) AR.offerUndo(name + ' deleted', () => { this.unpack(q); if (!AR.audio.clock.playing) AR.audio.play(true); }); },
    /* Random loop for one shape or for all of them. */
    dice(o, what) {
      const list = (o ? [o] : this.objects).filter((q) => !q.leaving && q.ready()); if (!list.length) return; const was = list.map((q) => [q, q.steps.map((s) => [s.on, s.v]), q.n]);
      for (const q of list) q.randomize(what || 'both'); this.emit('random', o);
      AR.offerUndo(o ? 'New ' + (what === 'notes' ? 'notes' : what === 'rhythm' ? 'rhythm' : 'loop') + ' for ' + o.info.name : 'New loops for everything', () => { for (const [q, st, n] of was) { if (q.leaving) continue; st.forEach((s, i) => { q.steps[i].on = s[0]; q.steps[i].v = s[1]; }); q.n = n; q.pushSteps(); } });
    },
    clear() { for (const o of this.objects.slice()) this.remove(o); },
    byId(id) { return this.objects.find((o) => o.id === id); },

    /* ---------------- what is under the hand ---------------- */
    handleAt(o) {                                              // the wave tab next to the shape
      const right = o.x < this.W - this.SHELF - o.r - 70, low = o.y < this.H - o.r - 60, a = (right ? 0 : Math.PI) + (right === low ? 1 : -1) * 0.72;
      const d = o.r + 34 * this.C; return { x: o.x + Math.cos(a) * d * 1.06, y: o.y + Math.sin(a) * d, a };
    },
    pick(x, y, p) {
      const m = p && p.kind === 'hand' ? 1 : p && p.kind === 'touch' ? 0.75 : 0.6;
      if (p && p.kind === 'hand') { const el = AR.ui.at(x, y); if (el) return { type: 'ui', el }; }
      if (AR.unfold.active) return AR.unfold.pick(x, y);
      const k = AR.ui.shelfAt(x, y); if (k) return { type: 'shelf', kind: k };
      let best = null, bd = 1e9;
      for (const o of this.objects) {
        if (o.leaving || !o.ready()) continue; const h = this.handleAt(o), dh = Math.hypot(x - h.x, y - h.y);
        if (dh < 24 + 16 * m && dh < bd) { bd = dh; best = { type: 'handle', o }; }
      }
      if (best) return best;
      for (const o of this.objects) {
        if (o.leaving) continue; const d = Math.hypot(x - o.x, y - o.y), R = o.r;
        if (d < Math.max(0.74 * R, 34 * this.C)) { if (d - 30 < bd) { bd = d - 30; best = { type: 'core', o }; } } else if (d < R * 1.12 + 26 * m) { if (d < bd) { bd = d; best = { type: 'rim', o }; } }
      }
      return best;
    },
    other(p) { return this.pointers.find((q) => q !== p && q.down && q.grab); },

    /* ---------------- pinch closed ---------------- */
    down(p, now) {
      p.grab = null; p.t0 = now; p.x0 = p.x; p.y0 = p.y; p.travel = 0;
      const hit = this.pick(p.x, p.y, p); this.emit('pinch', p);
      if (hit && hit.type === 'ui') { p.grab = { mode: 'ui', el: hit.el }; AR.ui.begin(hit.el, p); return; }
      if (AR.unfold.active) { AR.unfold.down(p, hit); return; }
      const q = this.other(p), held = q && (q.grab.mode === 'move' || q.grab.mode === 'rim') ? q.grab.o : null;

      if (hit && hit.type === 'shelf') { const o = this.create(hit.kind, p.x, p.y); p.grab = { mode: 'move', o, dx: 0, dy: 0, spawn: true }; return; }
      if (held && (!hit || hit.o === held)) { this.pair(q, p, held); return; }
      if (!hit) {
        p.grab = { mode: 'free' };
        if (q && q.grab.mode === 'free' && Math.hypot(p.x - q.x, p.y - q.y) < 0.34 * this.W) this.seed = { a: q, b: p, o: null, kind: null };
        return;
      }
      const o = hit.o; this.last = o; this.objects.splice(this.objects.indexOf(o), 1); this.objects.push(o);
      if (hit.type === 'handle') { p.grab = { mode: 'string', o }; return; }
      if (hit.type === 'rim') { p.grab = { mode: 'rim', o, d0: Math.max(20, Math.hypot(p.x - o.x, p.y - o.y)), a0: Math.atan2(p.y - o.y, p.x - o.x), turn: 0, size0: o.size, rot0: o.rot, axis: null }; return; }
      p.grab = { mode: 'move', o, dx: p.x - o.x, dy: p.y - o.y };
    },
    pair(a, b, o) {
      const g = { mode: 'pair', o, a, b, d0: Math.max(30, Math.hypot(a.x - b.x, a.y - b.y)), a0: Math.atan2(b.y - a.y, b.x - a.x), turn: 0, size0: o.size, rot0: o.rot, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, ox: o.x, oy: o.y };
      a.grab = g; b.grab = g; this.emit('pair', o);
    },

    /* ---------------- pinch opened ---------------- */
    up(p, now) {
      const g = p.grab; p.grab = null; if (!g) return;
      const quick = now - p.t0 < 420 && p.travel < Math.max(0.022 * this.H, p.kind === 'touch' ? 12 : 0) && !p.cancel;
      if (g.mode === 'ui') { AR.ui.end(g.el, p); return; }
      if (g.mode === 'unfold') { AR.unfold.up(p, g, quick); return; }
      if (this.seed && (this.seed.a === p || this.seed.b === p)) { this.endSeed(p); return; }
      if (g.mode === 'pair') {
        const q = g.a === p ? g.b : g.a; this.settle(g.o); this.emit('transformed', g.o);
        if (q.down) { q.grab = { mode: 'move', o: g.o, dx: q.x - g.o.x, dy: q.y - g.o.y }; q.t0 = now - 1000; } return;
      }
      if (g.mode === 'string') { if (quick) AR.unfold.start(g.o); return; }
      const o = g.o; if (!o) return;
      if (g.mode === 'rim') {
        if (quick && !g.axis) this.toggleStep(o, p.x0, p.y0); else { this.settle(o); this.emit('transformed', o); } return;
      }
      if (g.mode === 'move') {
        if (g.spawn && quick) { this.autoPlace(o); this.emit('placed', o); return; }
        if (o.x < this.SHELF && !quick) { this.discard(o); return; }
        if (quick) { this.toggle(o); return; }
        this.emit(g.spawn ? 'placed' : 'moved', o);
      }
    },
    lost(p) { p.grab = null; this.hover.delete(p.id); },
    settle(o) { const a = o.stepAngle(); o.rotTo = Math.round(o.rot / a) * a; },
    toggle(o) { o.on = !o.on; o.pulse = 1; o.say(o.on ? 'on' : 'off'); this.emit('toggle', o); },
    toggleStep(o, x, y) {
      if (o.flow) return; const a = Math.atan2(y - o.y, x - o.x) + Math.PI / 2 - o.rot, i = ((Math.round(a / o.stepAngle()) % o.S) + o.S) % o.S, s = o.steps[i];
      s.on = !s.on; if (s.on && !o.tonal()) s.v = 1; o.n = 0; o.flash[i] = 1; o.pushSteps(); o.say(fmt.hits(o.countOn())); this.emit('step', o);
    },
    autoPlace(o) {                                             // a short pinch on the shelf: the shape finds a free spot by itself
      const L = this.SHELF + this.R0 * 1.5, R = this.W - this.SHELF - this.R0 * 1.2, spots = [];
      for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) spots.push([L + (R - L) * (c + (r ? 0.5 : 0)) / 3.5, this.H * (0.30 + r * 0.34)]);
      let best = spots[0], bd = -1; for (const s of spots) { let d = 1e9; for (const q of this.objects) if (q !== o && !q.leaving) d = Math.min(d, Math.hypot(q.x - s[0], q.y - s[1])); if (d > bd + 1) { bd = d; best = s; } }
      o.to = { x: best[0], y: best[1] };
    },

    /* ---------------- a shape is born between two hands ---------------- */
    moveSeed() {
      const s = this.seed, d = Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y), x = (s.a.x + s.b.x) / 2, y = (s.a.y + s.b.y) / 2, r = d * 0.42;
      s.x = x; s.y = y; s.r = r;
      const f = clamp((y / this.H - AR.SLOT0) / AR.SLOTH, 0, AR.ORDER.length - 2), k = AR.ORDER[Math.round(f)];   // hand height picks the instrument, as on the shelf
      if (r > this.R0 * 0.55) {
        if (!s.o || (s.kind !== k && Math.abs(f - AR.ORDER.indexOf(s.kind)) > 0.62)) { if (s.o) { const i = this.objects.indexOf(s.o); AR.audio.remove(s.o.id); this.objects.splice(i, 1); } s.kind = k; s.o = this.create(k, x, y); s.o.grow = 0.6; }
        s.o.x = x; s.o.y = y; s.o.size = clamp(r / this.R0, 0.5, 1.75);
      }
    },
    endSeed(p) {
      const s = this.seed, q = s.a === p ? s.b : s.a; this.seed = null;
      if (s.o) { if (q.down) { q.grab = { mode: 'move', o: s.o, dx: q.x - s.o.x, dy: q.y - s.o.y }; q.t0 = -1e9; } this.emit('born', s.o); this.emit('placed', s.o); }
    },

    /* ---------------- every frame ---------------- */
    frame(now, dt) {
      this.pointers = AR.hands.list.filter((h) => h.alive).concat(AR.mouse.alive ? [AR.mouse] : [], AR.touches);
      for (const p of this.pointers) {
        if (p.px !== undefined && p.down) p.travel = Math.max(p.travel || 0, Math.hypot(p.x - p.x0, p.y - p.y0)); p.px = p.x;
        p.hot = p.down || p.fist ? null : this.pick(p.x, p.y, p);
        const g = p.grab; if (!g || !p.down) continue;
        if (g.mode === 'ui') AR.ui.drag(g.el, p);
        else if (g.mode === 'unfold') AR.unfold.move(p, g, now);
        else if (g.mode === 'move') {
          const o = g.o; o.to = null;
          if (g.spawn || p.travel > 0.012 * this.H || now - p.t0 > 420) { o.x = clamp(p.x - g.dx, 30, this.W - 30); o.y = clamp(p.y - g.dy, 40, this.H - 40); }
          if (p.travel > 0.02 * this.H) o.say('brightness ' + fmt.cut(o) + ', ' + fmt.pan(o.pan()));
        } else if (g.mode === 'rim') {
          const o = g.o, d = Math.hypot(p.x - o.x, p.y - o.y), a = Math.atan2(p.y - o.y, p.x - o.x), da = wrap(a - g.a0); g.a0 = a; g.turn += da;
          if (!g.axis) { const dr = Math.abs(d / g.d0 - 1) / 0.13, dt2 = Math.abs(g.turn) / 0.20; if (Math.max(dr, dt2) > 1) { g.axis = dr > dt2 ? 'size' : 'turn'; g.d1 = d; g.t1 = g.turn; } }
          if (g.axis === 'size') { o.size = clamp(g.size0 * d / g.d1, 0.45, 1.75); o.say('volume ' + fmt.db(o.gain())); }
          if (g.axis === 'turn') { o.rotTo = undefined; o.rot = g.rot0 + g.turn - g.t1; o.say(fmt.shift(o)); }
        } else if (g.mode === 'pair' && g.a === p) {
          const o = g.o, { a, b } = g, d = Math.max(30, Math.hypot(a.x - b.x, a.y - b.y)), an = Math.atan2(b.y - a.y, b.x - a.x); g.turn += wrap(an - g.a0); g.a0 = an;
          const dead = 0.17, turn = Math.sign(g.turn) * Math.max(0, Math.abs(g.turn) - dead), size = clamp(g.size0 * d / g.d0, 0.45, 1.75), k = size / g.size0, c = Math.cos(turn), s = Math.sin(turn);
          o.rotTo = undefined; o.to = null; o.size = size; o.rot = g.rot0 + turn; const rx = (g.ox - g.mx) * k, ry = (g.oy - g.my) * k;
          o.x = clamp((a.x + b.x) / 2 + rx * c - ry * s, 30, this.W - 30); o.y = clamp((a.y + b.y) / 2 + rx * s + ry * c, 40, this.H - 40);
          o.say('volume ' + fmt.db(o.gain()) + (turn ? ', ' + fmt.shift(o) : ''));
        } else if (g.mode === 'string') { const h = this.handleAt(g.o); if (Math.hypot(p.x - h.x, p.y - h.y) > 0.16 * this.H) { AR.unfold.start(g.o); p.grab = null; } }
      }
      if (this.seed) this.moveSeed();
      this.fist(now, dt);

      for (let i = this.objects.length - 1; i >= 0; i--) {
        const o = this.objects[i];
        o.grow += ((o.leaving ? 0 : 1) - o.grow) * (1 - Math.exp(-dt / 0.07)); o.pulse *= Math.exp(-dt / 0.10); o.noteT = Math.max(0, o.noteT - dt);
        for (let k = 0; k < 16; k++) o.flash[k] *= Math.exp(-dt / 0.14);
        if (o.rotTo !== undefined) { o.rot += (o.rotTo - o.rot) * (1 - Math.exp(-dt / 0.05)); if (Math.abs(o.rotTo - o.rot) < 0.001) { o.rot = o.rotTo; o.rotTo = undefined; } }
        if (o.to) { const k = 1 - Math.exp(-dt / 0.09); o.x += (o.to.x - o.x) * k; o.y += (o.to.y - o.y) * k; if (Math.hypot(o.to.x - o.x, o.to.y - o.y) < 0.5) o.to = null; }
        if (o.leaving) { if (o.grow < 0.03) this.objects.splice(i, 1); continue; }
        const q = o.params(), s = o.sent, m = {}; let any = false;
        for (const k in q) if (s[k] === undefined || Math.abs(s[k] - q[k]) > (k === 'rot' || k === 'on' ? 0 : 0.002)) { m[k] = s[k] = q[k]; any = true; }
        if (any) AR.audio.set(o.id, m);
      }
    },

    /* Fist: master filter. Down from where it closed: darker. Up: thinner. */
    fist(now, dt) {
      const h = this.djHand && this.djHand.alive && this.djHand.fist ? this.djHand : AR.hands.list.find((q) => q.alive && q.fist && !q.down && now - q.fistSince > 260 && !AR.ui.at(q.x, q.y));
      if (h && AR.unfold.active) { this.djHand = null; AR.unfold.fist(h, now); }
      else if (h) {
        if (this.djHand !== h) { this.djHand = h; h.djY = h.lm[28]; this.emit('fist'); }
        const v = clamp((h.djY - h.lm[28]) / (0.26 * this.H), -1, 1); this.djTarget = Math.abs(v) < 0.06 ? 0 : v; if (Math.abs(v) > 0.5) this.emit('fistmove');
      } else { this.djHand = null; this.djTarget = 0; if (AR.unfold.active) AR.unfold.fist(null, now); }
      const was = this.dj; this.dj += ((this.djTarget || 0) - this.dj) * (1 - Math.exp(-dt / 0.045)); if (Math.abs(this.dj) < 0.004 && !this.djTarget) this.dj = 0; if (this.dj !== was) AR.audio.dj(this.dj);
    },

    /* ---------------- save and load ---------------- */
    pack(o) {
      const q = { kind: o.kind, x: +(o.x / this.W).toFixed(4), y: +(o.y / this.H).toFixed(4), size: +o.size.toFixed(3), rot: o.rotSteps(), on: o.on, wave: o.waveEdited ? Array.from(o.wave, (w) => Math.round(w * 1000)) : null };
      Object.assign(q, o.mode()); if (o.sample) Object.assign(q, { a: o.a, b: o.b, pitch: o.pitch, flow: o.flow, other: o.other, sound: { sr: AR.audio.ctx.sampleRate, base: o.base, pcm: o.packSample() } }); return q;
    },
    unpack(q) {
      if (!INFO[q.kind] || (q.kind === 'voice' && !q.sound)) return null; const o = new Obj(q.kind, q.x * this.W, q.y * this.H); o.size = clamp(q.size || 1, 0.45, 1.75); o.on = q.on !== false; if (q.rot !== undefined) o.rot = q.rot * o.stepAngle();
      if (q.sound) { o.flow = !!q.flow; o.a = q.a || 0; o.b = q.b || 1; o.pitch = q.pitch || 0; o.other = q.other || null; }
      if (q.steps) o.setMode({ steps: q.steps, n: q.n === undefined ? -1 : q.n, fx: q.fx || o.fx, soft: q.soft === undefined ? o.soft : q.soft }); else if (q.n !== undefined) o.setCount(q.n, true);
      if (q.wave && q.wave.length === E.WAVE_N) { o.wave = Float32Array.from(q.wave, (w) => w / 1000); o.waveEdited = true; }
      this.objects.push(o); AR.audio.add(o, Object.assign({ steps: o.stepArray() }, o.params())); this.last = o;
      if (q.sound) {
        const s = atob(q.sound.pcm), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const a = new Int16Array(u.buffer), k = q.sound.sr / AR.audio.ctx.sampleRate, b = new Float32Array(Math.floor((a.length - 1) / k));
        for (let i = 0; i < b.length; i++) { const x = i * k, j = Math.floor(x); b[i] = (a[j] + (a[j + 1] - a[j]) * (x - j)) / 32767; } o.setSample(b, q.sound.base);
      }
      return o;
    },
    save() { return { v: 2, bpm: AR.audio.bpm, mood: AR.audio.mood, objects: this.objects.filter((o) => !o.leaving && o.ready()).map((o) => this.pack(o)) }; },
    load(d) {
      if (!d || !Array.isArray(d.objects)) return; AR.audio.setBpm(d.bpm || 106); AR.audio.setMood(d.mood || 0); for (const q of d.objects) this.unpack(q); this.emit('loaded');
    },
    /* a whole random track */
    surprise() { this.load(Object.assign({}, this.EXAMPLE, { bpm: 84 + Math.floor(Math.random() * 45), mood: Math.floor(Math.random() * E.MOODS.length) })); for (const o of this.objects) if (!o.leaving) o.randomize('both'); },
    EXAMPLE: { bpm: 106, mood: 0, objects: [
      { kind: 'kick', x: 0.245, y: 0.60, size: 1.08, n: 4 }, { kind: 'snare', x: 0.43, y: 0.355, size: 0.9, n: 2 }, { kind: 'hat', x: 0.645, y: 0.19, size: 0.72, n: 4 },
      { kind: 'bass', x: 0.51, y: 0.655, size: 0.95, n: 3 }, { kind: 'keys', x: 0.745, y: 0.50, size: 1.02, n: 5 }, { kind: 'pad', x: 0.24, y: 0.235, size: 1.0, n: 0 }] },
  };
  AR.touches = [];                                             // fingers on a touch screen, each one works like a pinch
  AR.Obj = Obj; AR.PATTERN = PATTERN;
  AR.mouse = { id: 'mouse', kind: 'mouse', alive: false, down: false, x: 0, y: 0, speed: 0 };
})();
