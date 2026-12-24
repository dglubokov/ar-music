/*
  engine.js: the sound engine.

  The whole file is wrapped in one function, engineModule(). It is needed in two places:
    1) in the browser audio thread (AudioWorklet), where it computes the sound;
    2) on the page and in tests, which take constants from it and buildTable().

  Why a separate audio thread: rhythm is counted in samples, so neither the camera,
  nor the drawing can throw it off.

  Signal path:
    loop voices -> filter (height of the shape) -> gain (size) -> pan (left/right)
    -> sum + echo + reverb -> master filter (fist) -> soft saturation -> limiter
*/
function engineModule() {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Instruments. S: steps per circle, d: step length in sixteenths.  */
  /* cut: filter cutoff range, Hz. dly/rev: sends to echo and reverb.    */
  /* duck: how much the kick ducks this instrument.               */
  /* ------------------------------------------------------------------ */
  const KINDS = {
    kick:  { S: 16, d: 1, cut: [110, 9000],   dly: 0.00, rev: 0.015, duck: 0.00, vol: 0.50 },
    snare: { S: 16, d: 1, cut: [800, 17000],  dly: 0.05, rev: 0.16,  duck: 0.00, vol: 0.62 },
    hat:   { S: 8,  d: 1, cut: [4000, 19000], dly: 0.05, rev: 0.05,  duck: 0.00, vol: 0.72 },
    bass:  { S: 16, d: 1, cut: [130, 6000],   dly: 0.00, rev: 0.02,  duck: 0.45, vol: 0.34 },
    keys:  { S: 16, d: 2, cut: [260, 13000],  dly: 0.34, rev: 0.30,  duck: 0.18, vol: 0.42 },
    pad:   { S: 16, d: 2, cut: [170, 8000],   dly: 0.05, rev: 0.42,  duck: 0.50, vol: 0.17 },
    voice: { S: 16, d: 1, cut: [180, 17000],  dly: 0.16, rev: 0.20,  duck: 0.10, vol: 0.50 },
  };

  /* Harmony: four chords, one bar each. bass: root (MIDI), rows: bass degrees
     relative to the root, pad: atmosphere voices, scale: melody pentatonic.
     Melody and bass take notes only from here, so a wrong note is impossible. */
  const MAJ = [0, 4, 7, 11, 12, 16, 19], MIN = [0, 3, 7, 10, 12, 15, 19], SIX = [0, 4, 7, 9, 12, 16, 19];
  const MOODS = [
    { name: 'Night', scale: [57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81], chords: [
      { bass: 33, rows: MIN, pad: [57, 60, 64, 67, 71] },
      { bass: 29, rows: MAJ, pad: [53, 57, 60, 64, 67] },
      { bass: 36, rows: MAJ, pad: [55, 60, 64, 67, 71] },
      { bass: 31, rows: SIX, pad: [55, 59, 62, 64, 69] } ] },
    { name: 'Warmth', scale: [55, 57, 60, 62, 64, 67, 69, 72, 74, 76, 79], chords: [
      { bass: 36, rows: MAJ, pad: [55, 60, 64, 67, 71] },
      { bass: 33, rows: MIN, pad: [55, 60, 64, 67, 71] },
      { bass: 29, rows: MAJ, pad: [53, 57, 60, 64, 67] },
      { bass: 31, rows: SIX, pad: [55, 59, 62, 64, 69] } ] },
    { name: 'Space', scale: [57, 60, 62, 65, 67, 69, 72, 74, 77, 79, 81], chords: [
      { bass: 38, rows: MIN, pad: [53, 57, 60, 64, 69] },
      { bass: 31, rows: SIX, pad: [53, 59, 62, 64, 69] },
      { bass: 38, rows: MIN, pad: [57, 60, 64, 65, 72] },
      { bass: 33, rows: MIN, pad: [55, 60, 64, 67, 72] } ] },
    { name: 'Mist', scale: [55, 57, 59, 62, 64, 67, 69, 71, 74, 76, 79], chords: [
      { bass: 40, rows: MIN, pad: [55, 59, 62, 66, 71] },
      { bass: 36, rows: MAJ, pad: [52, 55, 59, 64, 67] },
      { bass: 33, rows: MIN, pad: [55, 60, 64, 67, 71] },
      { bass: 35, rows: MIN, pad: [54, 57, 62, 66, 69] } ] },
  ];
  const KEYS_ROWS = 11, BASS_ROWS = 7, VOICE_ROWS = 9;
  /* How fast to play a recording for a given row (4 is the middle). A sound with a pitch, such as
     "aaa", is tuned to the nearest note of the melody scale and then moves along that scale.
     A knock has no pitch, so it is simply played higher or lower. */
  const KNOCK = [-12, -7, -5, -3, 0, 3, 5, 7, 12];
  function voiceRate(row, base, scale) {
    if (base === null || base === undefined) return Math.pow(2, KNOCK[row] / 12);
    const note = (i) => scale[((i % 5) + 5) % 5] + 12 * Math.floor(i / 5);
    let near = 0; for (let i = -20; i < 25; i++) if (Math.abs(note(i) - base) < Math.abs(note(near) - base)) near = i;
    return Math.pow(2, (note(near + row - 4) - base) / 12);
  }
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  /* ------------------------------------------------------------------ */
  /* Wave -> set of tables                                               */
  /* ------------------------------------------------------------------ */
  /* One wave period (WAVE_N points) is expanded into a Fourier series. Every pitch
     needs its own version without harmonics above half the sample rate,
     otherwise unwanted tones appear (aliasing). That is why one wave
     gives 16 tables, half an octave apart.                   */
  const WAVE_N = 512, HMAX = 255, LEVELS = [];
  let TABLE_SIZE = 0;
  for (let l = 0; l < 16; l++) {
    const h = Math.max(1, Math.floor(HMAX / Math.pow(2, l / 2)));
    const n = h > 128 ? 2048 : h > 64 ? 1024 : 512;
    LEVELS.push({ h, n, off: TABLE_SIZE });
    TABLE_SIZE += n;
  }
  const LV_N = LEVELS.map((l) => l.n), LV_OFF = LEVELS.map((l) => l.off);

  const twiddles = {};
  function fft(re, im, inverse) {
    const n = re.length;
    let tw = twiddles[n];
    if (!tw) {
      tw = twiddles[n] = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) };
      for (let i = 0; i < n / 2; i++) { tw.c[i] = Math.cos(2 * Math.PI * i / n); tw.s[i] = Math.sin(2 * Math.PI * i / n); }
    }
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const c = tw.c[k * step], s = inverse ? tw.s[k * step] : -tw.s[k * step];
          const a = i + k, b = a + half;
          const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  const scratch = { 512: null, 1024: null, 2048: null };
  function buffers(n) { return scratch[n] || (scratch[n] = { re: new Float64Array(n), im: new Float64Array(n) }); }
  const specRe = new Float64Array(HMAX + 1), specIm = new Float64Array(HMAX + 1);

  /* wave: Float32Array(WAVE_N). harmonics (optional): receives the
     harmonic amplitudes, the unfolded view shows them.                          */
  function buildTable(wave, out, harmonics) {
    const table = out || new Float32Array(TABLE_SIZE);
    const a = buffers(WAVE_N);
    for (let i = 0; i < WAVE_N; i++) { a.re[i] = wave[i]; a.im[i] = 0; }
    fft(a.re, a.im, false);
    for (let k = 1; k <= HMAX; k++) { specRe[k] = a.re[k] / WAVE_N; specIm[k] = a.im[k] / WAVE_N; }
    if (harmonics) for (let k = 1; k <= harmonics.length; k++) harmonics[k - 1] = 2 * Math.hypot(specRe[k] || 0, specIm[k] || 0);
    for (let l = 0; l < LEVELS.length; l++) {
      const { h, n, off } = LEVELS[l], b = buffers(n);
      b.re.fill(0); b.im.fill(0);
      for (let k = 1; k <= h; k++) { b.re[k] = specRe[k]; b.im[k] = specIm[k]; b.re[n - k] = specRe[k]; b.im[n - k] = -specIm[k]; }
      fft(b.re, b.im, true);
      for (let i = 0; i < n; i++) table[off + i] = b.re[i];
    }
    return table;
  }

  function additive(amps) {
    const w = new Float32Array(WAVE_N);
    let peak = 0;
    for (let i = 0; i < WAVE_N; i++) {
      let s = 0;
      for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin(2 * Math.PI * (k + 1) * i / WAVE_N);
      w[i] = s; peak = Math.max(peak, Math.abs(s));
    }
    for (let i = 0; i < WAVE_N; i++) w[i] *= 0.86 / peak;
    return w;
  }
  /* a saw without ringing at the edge: upper harmonics fade out smoothly (Lanczos sigma factors) */
  const softSaw = (n, p) => additive(Array.from({ length: n }, (_, k) => { const x = Math.PI * (k + 1) / (n + 1); return Math.sin(x) / x / Math.pow(k + 1, p); }));

  const SHAPES = {
    sine: () => additive([1]),
    triangle: () => { const w = new Float32Array(WAVE_N); for (let i = 0; i < WAVE_N; i++) { const p = i / WAVE_N; w[i] = 0.86 * (p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4); } return w; },
    saw: () => { const w = new Float32Array(WAVE_N); for (let i = 0; i < WAVE_N; i++) { const p = i / WAVE_N; w[i] = 0.86 * (p < 0.5 ? 2 * p : 2 * p - 2); } return w; },
    square: () => { const w = new Float32Array(WAVE_N); for (let i = 0; i < WAVE_N; i++) w[i] = i < WAVE_N / 2 ? 0.7 : -0.7; return w; },
  };
  function defaultWave(kind) {
    switch (kind) {
      case 'kick': return SHAPES.sine();
      case 'snare': return additive([1, 0.0, 0.32, 0.0, 0.1]);
      case 'hat': return SHAPES.square();
      case 'bass': return softSaw(44, 1.0);
      case 'voice': return new Float32Array(WAVE_N).fill(0.8);   // here it is not a wave but the loudness over the recording
      case 'keys': return additive([1, 0.42, 0.10, 0.20, 0.04, 0.02, 0.07]);
      default: return softSaw(30, 1.15);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Engine                                                              */
  /* ------------------------------------------------------------------ */
  const BLOCK = 128;
  const sat = (x) => { if (x > 3) return 1; if (x < -3) return -1; const y = x * x; return x * (27 + y) / (27 + 9 * y); };
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  function createEngine(sr) {
    const decay = (sec) => Math.exp(-1 / (sec * sr));
    const levelFor = (f) => clamp(Math.ceil(2 * Math.log2(Math.max(1e-6, HMAX * f / (0.46 * sr)))), 0, LEVELS.length - 1);

    let seed = 22222;
    const noise = () => { seed = (seed * 1664525 + 1013904223) | 0; return seed / 2147483648; };

    /* Table lookup with linear interpolation. While hands sculpt the wave, the old
       and the new table crossfade, so there are no clicks.      */
    function osc(tr, ph, lv) {
      const n = LV_N[lv], off = LV_OFF[lv], x = ph * n, i = x | 0, fr = x - i, j = (i + 1) & (n - 1);
      const T = tr.table, a = T[off + i], s = a + (T[off + j] - a) * fr;
      if (tr.xf >= 1) return s;
      const P = tr.prev, b = P[off + i], q = b + (P[off + j] - b) * fr;
      return q + (s - q) * tr.xf;
    }

    /* ---------------- voices ---------------- */
    class Kick {
      constructor() { this.active = false; }
      start(at, v) { this.active = true; this.at = at; this.t = 0; this.ph = 0; this.pe = 1; this.ce = 1; this.ae = 1; this.v = 0.35 + 0.65 * v; }
      render(tr, L, R, n) {
        const kp = this.kp || (this.kp = decay(0.030)), kc = this.kc || (this.kc = decay(0.0035)), ka = this.ka || (this.ka = decay(0.115));
        const hold = 0.035 * sr, lv = 3;
        for (let i = this.at; i < n; i++) {
          this.pe *= kp; this.ce *= kc;
          const f = 47 + 118 * this.pe + 850 * this.ce;
          this.ph += f / sr; if (this.ph >= 1) this.ph -= 1;
          if (this.t > hold) this.ae *= ka;
          const att = this.t < 24 ? this.t / 24 : 1;
          L[i] += sat(osc(tr, this.ph, lv) * 2.1) * this.ae * att * this.v;
          this.t++;
        }
        this.at = 0;
        if (this.ae < 0.0008) this.active = false;
      }
    }

    class Snare {
      constructor() { this.active = false; this.b1 = 0; this.b2 = 0; }
      start(at, v) { this.active = true; this.at = at; this.t = 0; this.ph = 0; this.pe = 1; this.be = 1; this.ne = 1; this.v = 0.35 + 0.65 * v; this.b1 = this.b2 = 0; }
      render(tr, L, R, n) {
        const kp = this.kp || (this.kp = decay(0.011)), kb = this.kb || (this.kb = decay(0.060)), kn = this.kn || (this.kn = decay(0.085));
        const g = Math.tan(Math.PI * 1750 / sr), k = 1.25, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        const b1t = 0.0095 * sr, b2t = 0.0205 * sr, kBurst = this.kBurst || (this.kBurst = decay(0.0055));
        for (let i = this.at; i < n; i++) {
          this.pe *= kp; this.be *= kb;
          this.ph += (182 + 190 * this.pe) / sr; if (this.ph >= 1) this.ph -= 1;
          const w = osc(tr, this.ph, 4);
          /* three short bursts and a tail: this is what a clap sounds like */
          if (this.t < b2t) { if (this.t === (b1t | 0)) this.ne = 0.95; else this.ne *= kBurst; }
          else if (this.t === (b2t | 0) + 1) this.ne = 1;
          else this.ne *= kn;
          const x = noise() * this.ne * (0.62 + 0.55 * w);
          const v3 = x - this.b2, v1 = a1 * this.b1 + a2 * v3, v2 = this.b2 + a2 * this.b1 + a3 * v3;
          this.b1 = 2 * v1 - this.b1; this.b2 = 2 * v2 - this.b2;
          const hp = x - k * v1 - v2;
          L[i] += sat((v1 * 1.6 + hp * 0.9) * 1.9 + w * this.be * 0.5) * this.v;
          this.t++;
        }
        this.at = 0;
        if (this.t > 0.05 * sr && this.ne < 0.0008 && this.be < 0.0008) this.active = false;
      }
    }

    const HAT_F = [317.4, 451.1, 563.8, 787.3, 829.9, 1213.7];
    class Hat {
      constructor() { this.active = false; this.ph = new Float64Array(6); this.s = new Float64Array(4); }
      start(at, v) { this.active = true; this.at = at; this.e = 1; this.t = 0; this.v = 0.30 + 0.70 * v; this.k = decay(0.020 + 0.075 * v * v); this.s.fill(0); }
      render(tr, L, R, n) {
        const g = Math.tan(Math.PI * 7200 / sr), k = 1.3, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        const s = this.s, ph = this.ph;
        for (let i = this.at; i < n; i++) {
          let m = 0;
          for (let q = 0; q < 6; q++) { ph[q] += HAT_F[q] / sr; if (ph[q] >= 1) ph[q] -= 1; m += osc(tr, ph[q], q < 3 ? 5 : 7); }
          let x = m * 0.30 + noise() * 0.55;
          let v3 = x - s[1], v1 = a1 * s[0] + a2 * v3, v2 = s[1] + a2 * s[0] + a3 * v3;
          s[0] = 2 * v1 - s[0]; s[1] = 2 * v2 - s[1]; x = x - k * v1 - v2;
          v3 = x - s[3]; v1 = a1 * s[2] + a2 * v3; v2 = s[3] + a2 * s[2] + a3 * v3;
          s[2] = 2 * v1 - s[2]; s[3] = 2 * v2 - s[3]; x = x - k * v1 - v2;
          this.e *= this.k;
          const att = this.t < 16 ? this.t / 16 : 1;
          L[i] += x * this.e * att * this.v; this.t++;
        }
        this.at = 0;
        if (this.e < 0.0008) this.active = false;
      }
    }

    class Bass {
      constructor() { this.active = false; this.ph = 0; this.f = 0; this.a = 0; this.s1 = 0; this.s2 = 0; }
      start(at, v, freq, len) {
        this.at = at; this.fT = freq; if (!this.active) { this.f = freq; this.ph = 0; }
        this.active = true; this.fe = 1; this.de = 1; this.left = len; this.gate = true;
      }
      render(tr, L, R, n) {
        const glide = this.gl || (this.gl = 1 - decay(0.010)), kf = this.kf || (this.kf = decay(0.085)), kd = this.kd || (this.kd = decay(0.22));
        const up = 1 - decay(0.0025), dn = 1 - decay(0.035), lv = levelFor(this.fT);
        for (let i = this.at; i < n; i++) {
          if ((i & 15) === 0 || i === this.at) {
            const fc = Math.min(0.42 * sr, this.fT * 5 + 620 + 2600 * this.fe), g = Math.tan(Math.PI * fc / sr), k = 1.05;
            this.a1 = 1 / (1 + g * (g + k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
          }
          this.f += (this.fT - this.f) * glide;
          this.ph += this.f / sr; if (this.ph >= 1) this.ph -= 1;
          this.fe *= kf; this.de *= kd;
          if (--this.left <= 0) this.gate = false;
          const target = this.gate ? 0.62 + 0.38 * this.de : 0;
          this.a += (target - this.a) * (target > this.a ? up : dn);
          const x = osc(tr, this.ph, lv) * 0.9;
          const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
          this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
          /* a pure sine underneath keeps the weight of the bass, whatever hands do to the wave */
          const d = v2 * 1.25 + Math.sin(6.283185307 * this.ph) * 0.18;
          L[i] += sat(d * 1.9 + 0.55 * d * d) * this.a * 0.9;
        }
        this.at = 0;
        if (!this.gate && this.a < 0.0006) { this.active = false; this.a = 0; }
      }
    }

    class Pluck {
      constructor() { this.active = false; }
      start(at, v, freq) {
        this.active = true; this.at = at; this.t = 0; this.f = freq; this.p1 = 0; this.p2 = 0.37; this.e = 1; this.fe = 1; this.z1 = this.z2 = 0; this.v = 1;
        this.ke = decay(clamp(0.52 * Math.pow(330 / freq, 0.35), 0.25, 0.75)); this.lv = levelFor(freq * 1.004);
      }
      render(tr, L, R, n) {
        const kf = this.kf || (this.kf = decay(0.16));
        const d1 = this.f * 1.0026 / sr, d2 = this.f * 0.9974 / sr;
        for (let i = this.at; i < n; i++) {
          if ((i & 15) === 0 || i === this.at) this.c = 1 - Math.exp(-6.283185307 * Math.min(0.4 * sr, this.f * 2.2 + 900 + 6500 * this.fe) / sr);
          this.p1 += d1; if (this.p1 >= 1) this.p1 -= 1;
          this.p2 += d2; if (this.p2 >= 1) this.p2 -= 1;
          this.e *= this.ke; this.fe *= kf;
          const att = this.t < 96 ? this.t / 96 : 1, g = this.e * att * 0.62;
          this.z1 += (osc(tr, this.p1, this.lv) - this.z1) * this.c;
          this.z2 += (osc(tr, this.p2, this.lv) - this.z2) * this.c;
          L[i] += (this.z1 * 0.78 + this.z2 * 0.32) * g;
          R[i] += (this.z2 * 0.78 + this.z1 * 0.32) * g;
          this.t++;
        }
        this.at = 0;
        if (this.e < 0.0008) this.active = false;
      }
    }

    class PadVoice {
      constructor() { this.active = false; this.a = 0; }
      start(freq, k) {
        this.active = true; this.gate = true; this.f = freq; this.a = 0; this.lv = levelFor(freq * 1.006);
        this.p1 = (k * 0.317) % 1; this.p2 = (k * 0.593 + 0.21) % 1; this.lfo = k * 0.23; this.side = (k & 1) ? 0.66 : 0.34;
      }
      render(tr, L, R, n) {
        const up = this.up || (this.up = 1 - decay(0.28)), dn = this.dn || (this.dn = 1 - decay(0.42)), c = this.gate ? up : dn, T = this.gate ? 1 : 0;
        const drift = Math.sin(6.283185307 * this.lfo) * 0.0011; this.lfo += 0.21 * n / sr;
        const d1 = this.f * (1.0036 + drift) / sr, d2 = this.f * (0.9964 - drift) / sr, l = 0.30 * (1 - this.side) * 1.5, r = 0.30 * this.side * 1.5;
        for (let i = 0; i < n; i++) {
          this.p1 += d1; if (this.p1 >= 1) this.p1 -= 1;
          this.p2 += d2; if (this.p2 >= 1) this.p2 -= 1;
          this.a += (T - this.a) * c;
          const s1 = osc(tr, this.p1, this.lv) * this.a, s2 = osc(tr, this.p2, this.lv) * this.a;
          L[i] += s1 * (l + 0.12) + s2 * l * 0.45;
          R[i] += s2 * (r + 0.12) + s1 * r * 0.45;
        }
        if (!this.gate && this.a < 0.0006) this.active = false;
      }
    }

    /* Your own recording, one hit at a time. a and b cut the recording, soft makes the start and the end gradual. */
    class Sampler {
      constructor() { this.active = false; }
      start(at, rate, tr) { this.active = true; this.at = at; this.rate = rate; this.t = 0; this.fade = 1; this.cut = false; this.pos = 1 + (tr.sample ? tr.a * tr.sample.length : 0); }
      render(tr, L, R, n) {
        const B = tr.sample, V = tr.env; if (!B) { this.active = false; return; }
        const end = Math.min(B.length - 3, tr.b * B.length), kc = this.kc || (this.kc = decay(0.006)), q = 511 / B.length, s2 = tr.soft * tr.soft;
        const up = 1 / ((0.001 + 0.45 * s2) * sr), dn = 1 / ((0.004 + 0.60 * s2) * sr * this.rate);
        for (let i = this.at; i < n; i++) {
          const k = this.pos | 0; if (this.pos >= end) { this.active = false; break; }
          const f = this.pos - k, a = B[k - 1], b = B[k], c = B[k + 1], d = B[k + 2], u = this.pos * q, j = u | 0;
          const s = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
          const e = V ? V[j] + (V[j + 1] - V[j]) * (u - j) : 0.8, g = Math.min(1, this.t * up, (end - this.pos) * dn);
          if (this.cut) { this.fade *= kc; if (this.fade < 0.001) { this.active = false; break; } }
          const y = s * e * g * this.fade; L[i] += y; R[i] += y; this.pos += this.rate; this.t++;
        }
        this.at = 0;
      }
    }

    /* The same recording as an atmosphere: a cloud of short overlapping pieces (granular synthesis).
       A sound with a pitch sings the current chord, a knock turns into a texture. soft is the length of a piece. */
    const HANN = new Float32Array(1025); for (let i = 0; i <= 1024; i++) HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 1024);
    const NOISY = [1, 0.5, 1, 0.75, 1, 1.5];
    class Cloud {
      constructor() { this.g = Array.from({ length: 24 }, () => ({ on: false, at: 0, pos: 0, rate: 1, t: 0, len: 1, l: 0, r: 0 })); this.wait = 0; this.k = 0; }
      get busy() { for (const g of this.g) if (g.on) return true; return false; }
      spawn(tr, at, len) {
        const g = this.g.find((q) => !q.on); if (!g) return; const B = tr.sample, r01 = () => noise() * 0.5 + 0.5;
        let rate = NOISY[this.k % NOISY.length];
        if (tr.base !== null) { const ch = E.chordAt(E.tick).pad; let m = ch[this.k % ch.length] - tr.base; while (m > 7) m -= 12; while (m < -7) m += 12; rate = Math.pow(2, m / 12); }
        this.k++; rate *= Math.pow(2, tr.pitch / 12) * (1 + noise() * 0.003);
        const lo = 1 + tr.a * B.length, hi = Math.min(B.length - 2, tr.b * B.length), room = Math.max(0, hi - lo - len * rate), pan = 0.5 + noise() * 0.38;
        g.on = true; g.at = at; g.t = 0; g.pos = lo + r01() * room; g.len = Math.max(64, Math.min(len, (hi - lo) / rate - 2)); g.rate = rate;
        let e = 1e-9, c = 0; for (let i = 8; i < g.len; i += 16) { const x = B[(g.pos + i * rate) | 0] * HANN[(1024 * i / g.len) | 0]; e += x * x; c++; }   // every piece is brought to the same level, so that the cloud is even
        const lvl = clamp(0.115 / Math.sqrt(e / c), 0.3, 12); g.l = Math.cos(pan * 1.5708) * lvl; g.r = Math.sin(pan * 1.5708) * lvl;
      }
      render(tr, L, R, n, open) {
        const B = tr.sample, V = tr.env; if (!B) return; const len = (0.05 + 0.40 * tr.soft) * sr, every = Math.min(len, Math.max(400, (tr.b - tr.a) * B.length)) / 5;
        if (open) { while (this.wait < n) { this.spawn(tr, Math.max(0, this.wait | 0), len); this.wait += every * (1 + noise() * 0.35); } this.wait -= n; } else this.wait = 0;
        const q = 511 / B.length;
        for (const g of this.g) {
          if (!g.on) continue; const w = 1024 / g.len, e = (V ? V[Math.min(511, (g.pos * q) | 0)] : 0.8) * 1.25;
          for (let i = g.at; i < n; i++) {
            if (g.t >= g.len) { g.on = false; break; }
            const k = g.pos | 0, f = g.pos - k, y = (B[k] + (B[k + 1] - B[k]) * f) * HANN[(g.t * w) | 0] * e; L[i] += y * g.l; R[i] += y * g.r; g.pos += g.rate; g.t++;
          }
          g.at = 0;
        }
      }
    }

    const POLY = { voice: [Sampler, 4], kick: [Kick, 3], snare: [Snare, 3], hat: [Hat, 4], bass: [Bass, 1], keys: [Pluck, 9], pad: [PadVoice, 15] };

    /* ---------------- a loop (one shape on the screen) ---------------- */
    class Track {
      constructor(m) {
        const K = KINDS[m.kind];
        this.id = m.id; this.kind = m.kind; this.K = K;
        this.steps = new Float32Array(16).fill(-1); this.rot = 0; this.on = 1;
        this.gT = 0; this.g = 0; this.panT = 0; this.pan = 0; this.cT = 0.6; this.c = 0.6;
        this.table = null; this.prev = null; this.xf = 1; this.wait = null;
        this.voices = []; const [C, n] = POLY[m.kind]; for (let i = 0; i < n; i++) this.voices.push(new C());
        this.vi = 0; this.L = new Float32Array(BLOCK); this.R = new Float32Array(BLOCK);
        this.f = new Float64Array(8); this.stereo = m.kind === 'keys' || m.kind === 'pad' || m.kind === 'voice';
        this.meter = 0; this.dead = false; this.shape = 1; this.chord = -1; this.air = 0; this.lfo = 0; this.sample = null; this.env = null; this.base = null;
        this.a = 0; this.b = 1; this.soft = 0.15; this.pitch = 0; this.flow = m.kind === 'pad'; this.cloud = m.kind === 'voice' ? new Cloud() : null;
        this.echoT = this.verbT = this.driveT = 0; this.echo = this.verb = this.drive = 0;
        this.set(m); this.echo = this.echoT; this.verb = this.verbT; this.drive = this.driveT; this.g = 0; this.pan = this.panT; this.c = this.cT;
      }
      set(m) {
        if (m.steps) this.steps.set(m.steps);
        if (m.rot !== undefined) this.rot = m.rot | 0;
        if (m.gain !== undefined) this.gT = m.gain;
        if (m.pan !== undefined) this.panT = clamp(m.pan, -1, 1);
        if (m.cut !== undefined) this.cT = clamp(m.cut, 0, 1);
        if (m.on !== undefined) this.on = m.on ? 1 : 0;
        if (m.table) this.setTable(m.table);
        /* effects: 0..1 from the page; the send grows as a square, so small values are easy to set */
        if (m.echo !== undefined) this.echoT = clamp(m.echo, 0, 1); if (m.verb !== undefined) this.verbT = clamp(m.verb, 0, 1); if (m.drive !== undefined) this.driveT = clamp(m.drive, 0, 1);
        /* own recording */
        if (m.a !== undefined) this.a = clamp(m.a, 0, 0.98); if (m.b !== undefined) this.b = clamp(m.b, this.a + 0.01, 1);
        if (m.soft !== undefined) this.soft = clamp(m.soft, 0, 1); if (m.pitch !== undefined) this.pitch = clamp(m.pitch, -24, 24); if (m.flow !== undefined) this.flow = !!m.flow;
      }
      setTable(t) {
        if (!this.table) { this.table = t; return; }
        if (this.xf < 1) { if (this.wait) E.recycle(this.wait); this.wait = t; return; }
        if (this.prev) E.recycle(this.prev);
        this.prev = this.table; this.table = t; this.xf = 0;
      }
      stepAt(tick) { const S = this.K.S, i = (Math.floor(tick / this.K.d) - this.rot) % S; return i < 0 ? i + S : i; }
      voice() {
        const v = this.voices;
        for (let i = 0; i < v.length; i++) if (!v[i].active) return v[i];
        this.vi = (this.vi + 1) % v.length; return v[this.vi];
      }
      gapAfter(i) { const S = this.K.S; for (let k = 1; k <= S; k++) if (this.steps[(i + k) % S] >= 0) return k; return S; }
      hit(at, lvl, i, tick) {
        if (this.flow) return;
        if (this.kind === 'bass') {
          const ch = E.chordAt(tick), row = clamp(Math.round(lvl * (BASS_ROWS - 1)), 0, BASS_ROWS - 1);
          const len = Math.min(this.gapAfter(i) * this.K.d * 0.80, 3.4) * E.tickLen();
          this.voices[0].start(at, 1, mtof(ch.bass + ch.rows[row]), len);
        } else if (this.kind === 'keys') {
          const sc = MOODS[E.mood].scale, row = clamp(Math.round(lvl * (KEYS_ROWS - 1)), 0, KEYS_ROWS - 1);
          this.voice().start(at, 1, mtof(sc[row]));
        } else if (this.kind === 'voice') {
          if (!this.sample) return; for (const v of this.voices) if (v.active) v.cut = true;   // a new hit gently cuts the previous one
          this.voice().start(at, voiceRate(clamp(Math.round(lvl * (VOICE_ROWS - 1)), 0, VOICE_ROWS - 1), this.base, MOODS[E.mood].scale) * Math.pow(2, this.pitch / 12), this);
        } else this.voice().start(at, lvl);
        if (this.kind === 'kick' && this.on) { E.duckV = Math.min(1, this.gT * 1.1); E.duckAt = at; }
      }
      setChord(idx) {
        if (this.chord === idx) return; this.chord = idx;
        for (const v of this.voices) if (v.active) v.gate = false;
        const notes = MOODS[E.mood].chords[idx % 4].pad;
        for (let k = 0; k < notes.length; k++) { const v = this.voice(); v.start(mtof(notes[k]), k); }
      }
      silence() { this.chord = -1; for (const v of this.voices) v.gate = false; }
    }

    /* ---------------- shared effects ---------------- */
    class Reverb { /* eight delay lines with feedback through a Hadamard matrix */
      constructor() {
        const ms = [29.9, 33.7, 38.3, 42.1, 47.9, 53.3, 58.7, 64.1];
        this.len = ms.map((m) => Math.round(m * sr / 1000) | 1); this.buf = this.len.map((l) => new Float32Array(l + 64)); this.pos = new Int32Array(8);
        this.lp = new Float64Array(8); this.g = this.len.map((l) => Math.pow(10, -3 * l / (2.7 * sr)));
        this.ap = [4.7, 7.3, 11.9, 3.9, 8.1, 10.7].map((m) => ({ b: new Float32Array(Math.round(m * sr / 1000)), p: 0 }));
        this.pre = new Float32Array(Math.round(0.018 * sr) * 2); this.pp = 0; this.x = new Float64Array(8); this.oL = 0; this.oR = 0; this.ph = 0; this.hz = 0; this.hz2 = 0;
      }
      allpass(a, x) { const d = a.b[a.p], y = d - 0.62 * x; a.b[a.p] = x + 0.62 * y; if (++a.p >= a.b.length) a.p = 0; return y; }
      tick(l, r) {
        const P = this.pre, pl = P[this.pp], pr = P[this.pp + 1]; P[this.pp] = l; P[this.pp + 1] = r; this.pp += 2; if (this.pp >= P.length) this.pp = 0;
        const A = this.ap, a = this.allpass(A[2], this.allpass(A[1], this.allpass(A[0], pl))), b = this.allpass(A[5], this.allpass(A[4], this.allpass(A[3], pr)));
        const x = this.x; this.ph += 0.37 / sr; if (this.ph >= 1) this.ph -= 1;
        const mod = 7 + 6 * Math.sin(6.283185307 * this.ph);
        for (let i = 0; i < 8; i++) {
          const B = this.buf[i], n = B.length; let y;
          if (i < 2) { let rp = this.pos[i] - this.len[i] + mod; while (rp < 0) rp += n; const k = rp | 0, f = rp - k; y = B[k] + (B[(k + 1) % n] - B[k]) * f; }
          else { let rp = this.pos[i] - this.len[i]; if (rp < 0) rp += n; y = B[rp]; }
          this.lp[i] += (y - this.lp[i]) * 0.42; x[i] = this.lp[i] * this.g[i];
        }
        const oL = x[0] + x[2] - x[4] + x[6], oR = x[1] - x[3] + x[5] + x[7];
        for (let h = 1; h < 8; h <<= 1) for (let i = 0; i < 8; i += h << 1) for (let j = i; j < i + h; j++) { const u = x[j], v = x[j + h]; x[j] = u + v; x[j + h] = u - v; }
        for (let i = 0; i < 8; i++) { const B = this.buf[i]; B[this.pos[i]] = x[i] * 0.353553 + ((i & 1) ? b : a) * 0.5; if (++this.pos[i] >= B.length) this.pos[i] = 0; }
        this.hz += (oL - this.hz) * 0.022; this.hz2 += (oR - this.hz2) * 0.022; /* removes rumble below ~170 Hz */
        this.oL = oL - this.hz; this.oR = oR - this.hz2;
      }
    }
    class Echo { /* ping-pong, a delay of three sixteenths, tied to the tempo */
      constructor() { this.n = Math.ceil(sr * 1.6); this.l = new Float32Array(this.n); this.r = new Float32Array(this.n); this.p = 0; this.d = 0; this.zl = this.zr = this.hl = this.hr = 0; this.oL = this.oR = 0; }
      tick(l, r, target) {
        if (!this.d) this.d = target; this.d += (target - this.d) * 0.0004;
        let rp = this.p - this.d; if (rp < 0) rp += this.n; const k = rp | 0, f = rp - k, j = k + 1 >= this.n ? 0 : k + 1;
        const a = this.l[k] + (this.l[j] - this.l[k]) * f, b = this.r[k] + (this.r[j] - this.r[k]) * f;
        this.zl += (a - this.zl) * 0.38; this.zr += (b - this.zr) * 0.38; this.hl += (this.zl - this.hl) * 0.03; this.hr += (this.zr - this.hr) * 0.03;
        const x = this.zl - this.hl, y = this.zr - this.hr;
        this.l[this.p] = (l + r) * 0.6 + y * 0.46; this.r[this.p] = x * 0.92; if (++this.p >= this.n) this.p = 0;
        this.oL = x; this.oR = y;
      }
    }

    const reverb = new Reverb(), echo = new Echo();
    const sL = new Float32Array(BLOCK), sR = new Float32Array(BLOCK), dL = new Float32Array(BLOCK), dR = new Float32Array(BLOCK), vL = new Float32Array(BLOCK), vR = new Float32Array(BLOCK);
    const LA = Math.round(0.0016 * sr), laL = new Float32Array(LA), laR = new Float32Array(LA); let laP = 0, env = 0, lim = 1, hold = 0;
    const mf = new Float64Array(16);
    let sinceClock = 0;

    const E = {
      sr, bpm: 106, swing: 0.10, mood: 0, playing: false, pos: 0, tick: 0, tracks: [], duckV: 0, duckAt: 0, duck: 0,
      dj: 0, djT: 0, space: 1, spaceT: 1, vol: 0.78, volT: 0.78, focus: null, rec: null, hits: [], out: null, freeTables: [],
      tickLen() { return sr * 60 / this.bpm / 4; },
      chordAt(t) { return MOODS[this.mood].chords[Math.floor(t / 16) % 4]; },
      find(id) { for (const t of this.tracks) if (t.id === id) return t; return null; },
      recycle(t) { if (this.out) this.out({ t: 'free', buf: t }); },
      post(m) { if (this.out) this.out(m); },

      message(m) {
        switch (m.t) {
          case 'add': { const t = new Track(m); if (!t.table) t.table = buildTable(defaultWave(m.kind)); this.tracks.push(t); if (!this.playing) this.start(); else if (t.kind === 'pad') t.setChord(Math.floor(Math.max(0, this.tick - 1) / 16) % 4); break; }
          case 'del': { const t = this.find(m.id); if (t) t.dead = true; break; }
          case 'set': { const t = this.find(m.id); if (t) t.set(m); break; }
          case 'table': { const t = this.find(m.id); if (t) t.setTable(m.buf); break; }
          case 'sample': { const t = this.find(m.id); if (t) { t.sample = m.buf; t.base = m.base; } break; }
          case 'env': { const t = this.find(m.id); if (t) t.env = m.env; break; }
          case 'play': if (m.on) this.start(); else this.stop(); break;
          case 'bpm': this.bpm = clamp(m.v, 40, 220); break;
          case 'swing': this.swing = clamp(m.v, 0, 0.5); break;
          case 'mood': this.mood = m.v % MOODS.length; for (const t of this.tracks) if (t.kind === 'pad' && this.playing) { t.chord = -1; t.setChord(Math.floor(Math.max(0, this.tick - 1) / 16) % 4); } break;
          case 'dj': this.djT = clamp(m.v, -1, 1); break;
          case 'space': this.spaceT = clamp(m.v, 0, 2); break;
          case 'vol': this.volT = clamp(m.v, 0, 1.2); break;
          case 'focus': this.focus = m.id == null ? null : m.id; break;
          case 'hit': { const t = this.find(m.id); if (t) t.hit(0, m.v, 0, this.tick); break; }
          case 'rec': this.rec = m.on ? { l: new Float32Array(8192), r: new Float32Array(8192), n: 0 } : (this.flushRec(true), null); break;
        }
      },
      start() { if (this.playing) return; this.playing = true; this.pos = 0; this.tick = 0; for (const t of this.tracks) t.chord = -1; },
      stop() { this.playing = false; for (const t of this.tracks) if (t.kind === 'pad') t.silence(); },
      flushRec(last) { const r = this.rec; if (!r) return; const l = r.l.slice(0, r.n), q = r.r.slice(0, r.n); r.n = 0; this.post({ t: 'pcm', l, r: q, last: !!last }); },

      fire(k, at) {
        for (const t of this.tracks) {
          if (t.dead) continue;
          if (t.kind === 'pad') { if (k % 16 === 0 || t.chord < 0) t.setChord(Math.floor(k / 16) % 4); }
          if (k % t.K.d) continue;
          const i = t.stepAt(k), v = t.steps[i];
          if (v >= 0) { t.hit(at, v, i, k); if (t.on) this.hits.push(t.id, i); }
        }
      },

      process(oL, oR, n) {
        /* 1. clock: which sixteenths fall into this block */
        this.duckAt = 0;
        if (this.playing) {
          const rate = this.bpm * 4 / 60 / sr, end = this.pos + rate * n;
          for (;;) {
            const at = this.tick + ((this.tick & 1) ? this.swing : 0);
            if (at >= end) break;
            this.fire(this.tick, clamp(Math.floor((at - this.pos) / rate), 0, n - 1)); this.tick++;
          }
          this.pos = end;
        }
        sL.fill(0); sR.fill(0); dL.fill(0); dR.fill(0); vL.fill(0); vR.fill(0);

        /* 2. ducking envelope from the kick */
        const duckRel = Math.exp(-n / (0.115 * sr));
        const d0 = this.duck; if (this.duckV > 0) { this.duck = this.duckV; this.duckV = 0; } else this.duck *= duckRel;
        const d1 = this.duck;

        /* 3. each loop: voices -> filter -> gain -> pan */
        for (let q = 0; q < this.tracks.length; q++) {
          const t = this.tracks[q], K = t.K, L = t.L, R = t.R; L.fill(0); R.fill(0);
          let any = false;
          for (let v = 0; v < t.voices.length; v++) if (t.voices[v].active) { t.voices[v].render(t, L, R, n); any = true; }
          if (t.xf < 1) { t.xf = Math.min(1, t.xf + n / (0.014 * sr)); if (t.xf >= 1 && t.wait) { const w = t.wait; t.wait = null; this.recycle(t.prev); t.prev = t.table; t.table = w; t.xf = 0; } }

          if (t.cloud && (t.flow || t.cloud.busy)) { t.cloud.render(t, L, R, n, t.flow && this.playing && !t.dead && t.on === 1); any = true; }
          t.echo += (t.echoT - t.echo) * 0.1; t.verb += (t.verbT - t.verb) * 0.1; t.drive += (t.driveT - t.drive) * 0.1;
          if (t.drive > 0.002) {                               // overdrive: louder into the soft clip, the overall level stays about the same
            const k = 1 + 24 * t.drive * t.drive, q = 0.4 / sat(0.4 * k) * (1 + 0.5 * t.drive); for (let i = 0; i < n; i++) { L[i] = sat(L[i] * k) * q; if (t.stereo) R[i] = sat(R[i] * k) * q; }
          }
          const focus = this.focus !== null && this.focus !== t.id ? 0.22 : 1;
          const g0 = t.g, gT = t.dead ? 0 : t.gT * t.on * focus; t.g += (gT - t.g) * 0.14; const g1 = t.g;
          t.pan += (t.panT - t.pan) * 0.14; t.c += (t.cT - t.c) * 0.14;
          let shape0 = t.shape, shape1 = 1;
          if (t.flow) { /* shape outline = volume around the circle */
            const S = K.S, x = ((this.pos / K.d - t.rot) % S + S) % S, i = Math.floor(x), f = x - i, a = Math.max(0, t.steps[i % S]), b = Math.max(0, t.steps[(i + 1) % S]);
            const u = f * f * (3 - 2 * f); shape1 = this.playing ? Math.pow(a + (b - a) * u, 1.6) : 1; shape1 = shape0 + (shape1 - shape0) * 0.22; t.shape = shape1;
          }
          if (!any && t.meter < 1e-5 && (t.dead || Math.abs(t.f[1]) < 1e-7)) { t.meter = 0; if (t.dead) { this.tracks.splice(q--, 1); if (t.prev) this.recycle(t.prev); this.recycle(t.table); } continue; }

          let fc = K.cut[0] * Math.pow(K.cut[1] / K.cut[0], t.c);
          if (t.kind === 'pad') {                              // the atmosphere breathes: the filter drifts slowly, with a little air inside
            t.lfo = (t.lfo + 0.07 * n / sr) % 1; fc *= Math.pow(2, 0.45 * Math.sin(6.283185307 * t.lfo));
            t.air += ((this.playing && !t.dead ? 1 : 0) - t.air) * 0.01; const q = 0.045 * t.air; for (let i = 0; i < n; i++) { L[i] += noise() * q; R[i] += noise() * q; }
          }
          fc = Math.min(0.45 * sr, fc);
          const g = Math.tan(Math.PI * fc / sr), k1 = 1.75, k2 = 0.80, F = t.f;
          const a1 = 1 / (1 + g * (g + k1)), a2 = g * a1, a3 = g * a2, b1 = 1 / (1 + g * (g + k2)), b2 = g * b1, b3 = g * b2;
          const th = (t.pan + 1) * Math.PI / 4, pl = Math.cos(th) * 1.41421356, pr = Math.sin(th) * 1.41421356;
          const far = 1 - 0.45 * Math.max(0, t.verb - 0.6) / 0.4, vol = K.vol, sd = 1.1 * t.echo * t.echo, sv = 1.1 * t.verb * t.verb, dk = t.kind === 'voice' && t.flow ? 0.4 : K.duck; let peak = 0;   // a lot of reverb also moves the sound away
          for (let i = 0; i < n; i++) {
            const m = i / n;
            let x = L[i], v3 = x - F[1], v1 = a1 * F[0] + a2 * v3, v2 = F[1] + a2 * F[0] + a3 * v3; F[0] = 2 * v1 - F[0]; F[1] = 2 * v2 - F[1];
            x = v2; v3 = x - F[3]; v1 = b1 * F[2] + b2 * v3; v2 = F[3] + b2 * F[2] + b3 * v3; F[2] = 2 * v1 - F[2]; F[3] = 2 * v2 - F[3]; const l = v2; let r = l;
            if (t.stereo) {
              x = R[i]; v3 = x - F[5]; v1 = a1 * F[4] + a2 * v3; v2 = F[5] + a2 * F[4] + a3 * v3; F[4] = 2 * v1 - F[4]; F[5] = 2 * v2 - F[5];
              x = v2; v3 = x - F[7]; v1 = b1 * F[6] + b2 * v3; v2 = F[7] + b2 * F[6] + b3 * v3; F[6] = 2 * v1 - F[6]; F[7] = 2 * v2 - F[7]; r = v2;
            }
            const duck = 1 - dk * (d0 + (d1 - d0) * m), gg = (g0 + (g1 - g0) * m) * vol * duck * (shape0 + (shape1 - shape0) * m);
            const a = l * gg * pl, b = r * gg * pr;
            sL[i] += a * far; sR[i] += b * far; dL[i] += a * sd; dR[i] += b * sd; vL[i] += a * sv; vR[i] += b * sv;
            const p = Math.abs(a) + Math.abs(b); if (p > peak) peak = p;
          }
          t.meter = Math.max(peak * 0.5, t.meter * 0.86);
        }

        /* 4. echo, reverb, master filter, saturation, limiter */
        const dj0 = this.dj; this.dj += (this.djT - this.dj) * 0.10; if (Math.abs(this.dj) < 0.0005 && this.djT === 0) this.dj = 0;
        this.space += (this.spaceT - this.space) * 0.05; const v0 = this.vol; this.vol += (this.volT - this.vol) * 0.1; const v1_ = this.vol;
        const lpAmt = Math.max(0, -this.dj), hpAmt = Math.max(0, this.dj), useDJ = this.dj !== 0 || dj0 !== 0;
        const lf = Math.min(0.45 * sr, 19000 * Math.pow(95 / 19000, lpAmt)), hf = 18 * Math.pow(4200 / 18, hpAmt);
        const G = Math.tan(Math.PI * lf / sr), H = Math.tan(Math.PI * hf / sr), kq = 1.0;
        const A1 = 1 / (1 + G * (G + kq)), A2 = G * A1, A3 = G * A2, B1 = 1 / (1 + H * (H + kq)), B2 = H * B1, B3 = H * B2;
        const dt = this.tickLen() * 3, rel = 1 - Math.exp(-1 / (0.09 * sr));
        for (let i = 0; i < n; i++) {
          echo.tick(dL[i] * this.space, dR[i] * this.space, dt);
          reverb.tick((vL[i] + echo.oL * 0.22) * this.space, (vR[i] + echo.oR * 0.22) * this.space);
          let l = sL[i] + echo.oL * 0.9 + reverb.oL * 0.85, r = sR[i] + echo.oR * 0.9 + reverb.oR * 0.85;
          if (useDJ) for (let c = 0; c < 2; c++) {
            let x = c ? r : l; const o = c * 8;
            for (let s = 0; s < 2; s++) { const z = o + s * 2, w3 = x - mf[z + 1], w1 = A1 * mf[z] + A2 * w3, w2 = mf[z + 1] + A2 * mf[z] + A3 * w3; mf[z] = 2 * w1 - mf[z]; mf[z + 1] = 2 * w2 - mf[z + 1]; x = w2; }
            for (let s = 0; s < 2; s++) { const z = o + 4 + s * 2, w3 = x - mf[z + 1], w1 = B1 * mf[z] + B2 * w3, w2 = mf[z + 1] + B2 * mf[z] + B3 * w3; mf[z] = 2 * w1 - mf[z]; mf[z + 1] = 2 * w2 - mf[z + 1]; x = x - kq * w1 - w2; }
            if (c) r = x; else l = x;
          }
          const vv = v0 + (v1_ - v0) * (i / n); l *= vv; r *= vv;
          const p = Math.max(Math.abs(l), Math.abs(r));
          if (p >= env) { env = p; hold = LA; } else if (hold > 0) hold--; else env += (p - env) * rel;
          const want = env > 0.86 ? 0.86 / env : 1; lim += (want - lim) * (want < lim ? 0.09 : 0.002);
          const yl = laL[laP], yr = laR[laP]; laL[laP] = l; laR[laP] = r; if (++laP >= LA) laP = 0;
          l = yl * lim; r = yr * lim;
          oL[i] = l > 0.98 ? 0.98 : l < -0.98 ? -0.98 : l; oR[i] = r > 0.98 ? 0.98 : r < -0.98 ? -0.98 : r;
        }

        /* 5. recording and messages to the page */
        const rc = this.rec;
        if (rc) { for (let i = 0; i < n; i++) { rc.l[rc.n] = oL[i]; rc.r[rc.n++] = oR[i]; } if (rc.n >= 8192 - BLOCK) this.flushRec(false); }
        sinceClock += n;
        if (dj0 === 0 && this.dj === 0) mf.fill(0);
        if (sinceClock >= 512) {
          sinceClock = 0; const lv = []; for (const t of this.tracks) lv.push(t.id, t.meter);
          this.post({ t: 'clock', pos: this.pos, playing: this.playing, lv, hits: this.hits, lim }); this.hits = [];
        }
      },
    };
    return E;
  }

  const api = { KINDS, MOODS, KEYS_ROWS, BASS_ROWS, VOICE_ROWS, voiceRate, WAVE_N, TABLE_SIZE, LEVELS, SHAPES, buildTable, defaultWave, createEngine, mtof, fft };

  if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
    /* microphone: passes pieces of the input to the page */
    registerProcessor('ar-mic', class extends AudioWorkletProcessor {
      constructor() { super(); this.b = new Float32Array(512); this.n = 0; this.on = true; this.port.onmessage = () => { this.on = false; }; }
      process(inputs) {
        const x = inputs[0] && inputs[0][0]; if (x) for (let i = 0; i < x.length; i++) { this.b[this.n++] = x[i]; if (this.n === 512) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(512); this.n = 0; } }
        return this.on;
      }
    });
    registerProcessor('ar-engine', class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.e = createEngine(sampleRate);
        this.e.out = (m) => { if (m.t === 'free') this.port.postMessage(m, [m.buf.buffer]); else if (m.t === 'pcm') this.port.postMessage(m, [m.l.buffer, m.r.buffer]); else { m.time = currentTime; this.port.postMessage(m); } };
        this.port.onmessage = (ev) => this.e.message(ev.data);
      }
      process(inputs, outputs) { const o = outputs[0]; this.e.process(o[0], o[1] || o[0], o[0].length); return true; }
    });
  }
  return api;
}

if (typeof window !== 'undefined') { window.AR = window.AR || {}; window.AR.engineModule = engineModule; window.AR.E = engineModule(); }
if (typeof module !== 'undefined') module.exports = engineModule;
