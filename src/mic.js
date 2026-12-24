/*
  mic.js: your own sound. Listens to the microphone, waits for a sound, cuts it out and hands it to a shape.

  The loops go silent while it listens, otherwise the microphone would record them too.
  Nothing has to be pressed: recording starts when a sound begins and stops when it ends (4 s at most).
*/
(function () {
  'use strict';
  const AR = window.AR, A = AR.audio;
  const HUSH = 0.40, WAIT = 8, LONGEST = 4, TAIL = 0.30;       // seconds: silence before listening, patience, longest take, pause that ends it

  /* Pitch of a steady sound such as "aaa" (autocorrelation). For a knock it returns null. */
  function pitchAt(x, from, sr) {
    const n = 2048, lo = Math.floor(sr / 900), hi = Math.floor(sr / 75); if (from < 0 || from + n + hi > x.length) return null;
    const r = new Float32Array(hi + 1); let best = 0;
    for (let l = lo; l <= hi; l++) { let s = 0, a = 0, b = 0; for (let i = 0; i < n; i += 2) { const p = x[from + i], q = x[from + i + l]; s += p * q; a += p * p; b += q * q; } r[l] = s / (Math.sqrt(a * b) + 1e-9); if (r[l] > best) best = r[l]; }
    if (best < 0.8) return null;
    for (let l = lo + 1; l < hi; l++) if (r[l] > 0.92 * best && r[l] >= r[l - 1] && r[l] >= r[l + 1]) { const d = r[l - 1] - 2 * r[l] + r[l + 1], k = l + (d ? 0.5 * (r[l - 1] - r[l + 1]) / d : 0); return 69 + 12 * Math.log2(sr / k / 440); }
    return null;
  }
  function pitch(x, sr) {
    if (x.length < 0.2 * sr) return null; const a = pitchAt(x, Math.floor(x.length * 0.25), sr), b = pitchAt(x, Math.floor(x.length * 0.45), sr);
    return a !== null && b !== null && Math.abs(a - b) < 1.5 ? (a + b) / 2 : null;
  }

  /* Cut the silence off, remove the offset, even out the loudness, soften the ends. */
  function polish(x, sr, floor) {
    let dc = 0; for (const v of x) dc += v; dc /= x.length; let peak = 0; for (let i = 0; i < x.length; i++) { x[i] -= dc; peak = Math.max(peak, Math.abs(x[i])); }
    const gate = Math.max(peak * 0.06, floor * 2); let a = 0, b = x.length - 1; while (a < b && Math.abs(x[a]) < gate) a++; while (b > a && Math.abs(x[b]) < gate) b--;
    a = Math.max(0, a - Math.round(0.004 * sr)); b = Math.min(x.length, b + Math.round(0.06 * sr)); const y = x.slice(a, b), n = y.length; let e = 0; for (const v of y) e += v * v;
    const g = Math.min(0.9 / (peak + 1e-9), 0.24 / (Math.sqrt(e / n) + 1e-9)), i0 = Math.round(0.002 * sr), i1 = Math.min(n >> 1, Math.round(0.03 * sr));
    for (let i = 0; i < n; i++) y[i] *= g * Math.min(1, i / i0, (n - 1 - i) / i1); return y;
  }

  const M = AR.mic = {
    cur: null, pitch, polish,
    async listen(o) {
      this.cancel(); const c = this.cur = { o, state: 'ask', level: 0 }; o.rec = c;
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no access to the microphone');
        A.session('play-and-record'); c.stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (this.cur !== c) { c.stream.getTracks().forEach((t) => t.stop()); return; }
        await A.wake(); A.mute(true); c.state = 'hush'; c.muted = true;
        c.src = A.ctx.createMediaStreamSource(c.stream); c.node = new AudioWorkletNode(A.ctx, 'ar-mic', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        c.node.port.onmessage = (e) => { if (this.cur === c) this.hear(c, e.data); }; c.src.connect(c.node); c.node.connect(A.ctx.destination);
        c.keep = []; c.time = 0; c.floor = 0; c.floorN = 0; c.quiet = 0; c.len = 0;
      } catch (e) {
        if (this.cur !== c) return; const n = e && e.name;
        this.fail(n === 'NotAllowedError' ? 'The browser blocked the microphone. Allow it in the site settings and try again.' : n === 'NotFoundError' ? 'No microphone found.' : 'The microphone did not start: ' + (e && e.message || e));
      }
    },
    hear(c, x) {
      const sr = A.ctx.sampleRate, dt = x.length / sr; let e = 0; for (const v of x) e += v * v; const rms = Math.sqrt(e / x.length); c.time += dt; c.level += (Math.min(1, rms * 9) - c.level) * 0.5;
      if (c.state === 'hush') { if (c.time > HUSH * 0.5) { c.floor += rms; c.floorN++; } if (c.time > HUSH) { c.floor /= c.floorN || 1; c.gate = Math.min(0.05, Math.max(0.008, c.floor * 3.5)); c.state = 'wait'; c.time = 0; } return; }
      c.keep.push(x);
      if (c.state === 'wait') {
        if (rms > c.gate) { c.state = 'take'; c.time = 0; c.quiet = 0; } else { if (c.keep.length > 8) c.keep.shift(); if (c.time > WAIT) this.fail('I did not hear anything. Take My sound again and make it louder.'); }
        return;
      }
      c.quiet = rms < c.gate * 0.6 ? c.quiet + dt : 0; if (c.quiet > TAIL || c.time > LONGEST) this.finish(c, sr);
    },
    finish(c, sr) {
      const n = c.keep.reduce((s, k) => s + k.length, 0), x = new Float32Array(n); let p = 0; for (const k of c.keep) { x.set(k, p); p += k.length; }
      const y = polish(x, sr, c.floor); this.close(c); c.o.a = 0; c.o.b = 1; c.o.setSample(y, pitch(y, sr)); c.o.say(AR.fmt.n(y.length / sr, 1) + ' s recorded'); c.o.pulse = 1; AR.stage.emit('recorded', c.o);
    },
    close(c) {
      if (c.stream) c.stream.getTracks().forEach((t) => t.stop()); if (c.src) c.src.disconnect(); if (c.node) { c.node.port.onmessage = null; c.node.port.postMessage('stop'); c.node.disconnect(); }
      A.session('playback'); A.wake(); if (c.muted) A.mute(false); if (c.o.rec === c) c.o.rec = null; if (this.cur === c) this.cur = null;
    },
    fail(text) { const c = this.cur; if (!c) return; this.close(c); AR.report(text); if (!c.o.sample) AR.stage.remove(c.o); },
    cancel(o) { if (this.cur && (!o || this.cur.o === o)) { const c = this.cur; this.close(c); if (!o && !c.o.sample) AR.stage.remove(c.o); } },
  };
})();
