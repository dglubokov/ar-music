/*
  audio.js: bridge between the page and the sound engine.
  The page only sends commands (loop 5 gain = 0.8), engine.js computes the sound in its own thread.
*/
(function () {
  'use strict';
  const AR = window.AR, E = AR.E;
  const levels0 = {};
  const pool = [];                      // used tables come back here so that no garbage is created

  const A = AR.audio = {
    ctx: null, node: null, ready: false,
    clock: { pos: 0, time: 0, playing: false }, levels: new Map(), limiter: 1,
    bpm: 106, mood: 0, recording: false, recStart: 0, onHit: null, onPlay: null,

    /* iPhones treat page sound like a ringtone and mute it with the silent switch. This says it is music. */
    session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) { /* not supported */ } },
    /* resume() on iPhones may never answer, so do not wait for it longer than a moment */
    wake() { return Promise.race([this.ctx.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, 800))]); },

    async start() {
      if (this.ready) { await this.wake(); return; }
      this.session('playback');
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      const awake = this.wake();                               // at once, while the tap still counts as permission to play
      /* The audio thread code is passed as a string: from disk (file://) the browser will not load it as a separate file. */
      const code = '(' + AR.engineModule.toString() + ')();', data = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code), blob = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      const [first, second] = location.protocol === 'file:' ? [data, blob] : [blob, data];
      try { await this.ctx.audioWorklet.addModule(first); } catch (e) { await this.ctx.audioWorklet.addModule(second); }
      this.node = new AudioWorkletNode(this.ctx, 'ar-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.node.port.onmessage = (e) => this.receive(e.data);
      this.node.onprocessorerror = () => { AR.report && AR.report('The sound engine has stopped. Reload the page.'); };
      this.node.connect(this.ctx.destination);
      this.ready = true;
      this.send({ t: 'bpm', v: this.bpm }); this.send({ t: 'mood', v: this.mood });
      await awake;
    },

    send(m, transfer) { if (this.node) this.node.port.postMessage(m, transfer || []); },

    receive(m) {
      if (m.t === 'clock') {
        const was = this.clock.playing;
        this.clock.pos = m.pos; this.clock.time = m.time; this.clock.playing = m.playing; this.limiter = m.lim;
        for (let i = 0; i < m.lv.length; i += 2) this.levels.set(m.lv[i], m.lv[i + 1]);
        if (this.onHit) for (let i = 0; i < m.hits.length; i += 2) this.onHit(m.hits[i], m.hits[i + 1]);
        if (was !== m.playing && this.onPlay) this.onPlay(m.playing);
      } else if (m.t === 'free') { if (pool.length < 24) pool.push(m.buf); }
      else if (m.t === 'pcm') { this.chunks.push([m.l, m.r]); if (m.last) this.saveWav(); }
    },

    /* Where the playhead is now, in sixteenths. Output latency is taken into account,
       so that the picture matches what you hear. */
    position() {
      if (!this.ready || !this.clock.playing) return this.clock.pos;
      const lat = (this.ctx.outputLatency || this.ctx.baseLatency || 0);
      return Math.max(0, this.clock.pos + (this.ctx.currentTime - this.clock.time - lat) * this.bpm * 4 / 60);
    },
    latencyMs() { return this.ctx ? ((this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)) * 1000 : 0; },

    /* Changing the wave should change the timbre, not the volume. So the level is evened out,
       but only up to a point: a line pulled almost flat still goes quiet. */
    table(o) {
      const rms = (w) => { let m = 0, e = 0; for (const v of w) m += v; m /= w.length; for (const v of w) e += (v - m) * (v - m); return Math.sqrt(e / w.length); };
      const ref = levels0[o.kind] || (levels0[o.kind] = rms(E.defaultWave(o.kind)) || 1), g = Math.max(0.5, Math.min(2, ref / (rms(o.wave) + 1e-6)));
      return E.buildTable(Float32Array.from(o.wave, (v) => v * g), pool.pop() || new Float32Array(E.TABLE_SIZE));
    },
    add(o, p) { const table = this.table(o); this.send(Object.assign({ t: 'add', id: o.id, kind: o.kind, table }, p), [table.buffer]); },
    mute(on) { this.send({ t: 'vol', v: on ? 0 : 0.78 }); },
    sample(o) { const buf = Float32Array.from(o.sample); this.send({ t: 'env', id: o.id, env: Float32Array.from(o.wave) }); this.send({ t: 'sample', id: o.id, buf, base: o.base }, [buf.buffer]); },
    wave(o) { if (o.kind === 'voice') { this.send({ t: 'env', id: o.id, env: Float32Array.from(o.wave) }); return; } const buf = this.table(o); this.send({ t: 'table', id: o.id, buf }, [buf.buffer]); },
    set(id, p) { this.send(Object.assign({ t: 'set', id }, p)); },
    remove(id) { this.send({ t: 'del', id }); this.levels.delete(id); },
    play(on) { this.send({ t: 'play', on }); },
    setBpm(v) { this.bpm = Math.round(Math.max(60, Math.min(170, v))); this.send({ t: 'bpm', v: this.bpm }); },
    setMood(i) { this.mood = (i + E.MOODS.length) % E.MOODS.length; this.send({ t: 'mood', v: this.mood }); },
    dj(v) { this.send({ t: 'dj', v }); },
    focus(id) { this.send({ t: 'focus', id }); },
    hit(id, v) { this.send({ t: 'hit', id, v }); },

    record(on) {
      if (!this.ready || on === this.recording) return;
      this.recording = on;
      if (on) { this.chunks = []; this.recStart = performance.now(); }
      this.send({ t: 'rec', on });
    },
    saveWav() {
      const n = this.chunks.reduce((s, c) => s + c[0].length, 0); if (!n) return;
      const sr = this.ctx.sampleRate, b = new ArrayBuffer(44 + n * 4), v = new DataView(b);
      const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
      v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
      let o = 44;
      for (const [l, r] of this.chunks) for (let i = 0; i < l.length; i++, o += 4) { v.setInt16(o, l[i] * 32767, true); v.setInt16(o + 2, r[i] * 32767, true); }
      this.chunks = [];
      const d = new Date(), z = (x) => String(x).padStart(2, '0');
      const name = `ar-music-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.wav`;
      this.lastFile = { name, blob: new Blob([b], { type: 'audio/wav' }), seconds: n / sr };
      const a = document.createElement('a'); a.href = URL.createObjectURL(this.lastFile.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      if (this.onSaved) this.onSaved(this.lastFile);
    },
  };
})();
