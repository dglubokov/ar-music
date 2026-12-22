/*
  hands.js: camera -> 21 points on each hand -> gestures.

  1. Tracker runs the MediaPipe HandLandmarker model in a separate thread (Web Worker).
     If the thread does not start, it runs on the page. Frames are never sent anywhere.
  2. Hand smooths the points with a One Euro filter and does simple geometry:
     pinch, fist, number of raised fingers.
*/
(function () {
  'use strict';
  const AR = window.AR;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  /* ---------------- gesture thresholds: tune here ---------------- */
  const CFG = AR.gestures = {
    pinchOn: 0.25,        // pinch closed: distance between fingertips / palm size
    pinchOff: 0.40,       // pinch opened (larger than pinchOn, so that it does not flicker)
    pinchHold: 0.32,      // fingers begin to part: freeze the point so that the shape does not jerk
    slowGpuMs: 90,        // if the GPU takes longer than this per frame, switch to the CPU
    lostMs: 380,          // how long to wait for a lost hand without dropping the shape
    findHand: 0.4,        // how confident the model must be to find a new hand
    keepHand: 0.5,        // and to keep following one it has found
    zoom: 1.12,           // margin at the edges: the camera still sees a hand that has left the screen
    anchorY: 0.22,        // share of the margin cut off the top (the rest is at the bottom, where the palm is)
  };

  /* ---------------- One Euro: little jitter at rest, little lag in motion ---------------- */
  class OneEuro {
    constructor(min, beta) { this.min = min; this.beta = beta; this.x = null; this.dx = 0; }
    reset() { this.x = null; this.dx = 0; }
    next(v, dt) {
      if (this.x === null) { this.x = v; return v; }
      const a = (cut) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1); };
      const d = (v - this.x) / dt; this.dx += (d - this.dx) * a(1.2);
      this.x += (v - this.x) * a(this.min + this.beta * Math.abs(this.dx));
      return this.x;
    }
  }

  /* ---------------- how the camera frame lies on the screen ---------------- */
  const view = AR.view = {
    W: 1280, H: 720, vw: 1280, vh: 720, s: 1, ox: 0, oy: 0,
    layout(W, H, vw, vh) {
      this.W = W; this.H = H; this.vw = vw || this.vw; this.vh = vh || this.vh;
      this.s = Math.max(W / this.vw, H / this.vh) * CFG.zoom;
      this.ox = (W - this.vw * this.s) / 2; this.oy = (H - this.vh * this.s) * CFG.anchorY;
    },
    x(u) { return this.ox + (1 - u) * this.vw * this.s; },       // 1 - u: mirror
    y(v) { return this.oy + v * this.vh * this.s; },
    invX(x) { return 1 - (x - this.ox) / (this.vw * this.s); },
    invY(y) { return (y - this.oy) / (this.vh * this.s); },
  };

  /* ---------------- gesture geometry ---------------- */
  const TIP = [[5, 6, 8], [9, 10, 12], [13, 14, 16], [17, 18, 20]];
  function features(p, w) {           // p: points in pixels, w: points in metres (Float32Array of 63)
    const d2 = (a, b) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1]);
    const dw = (a, b) => Math.hypot(w[a * 3] - w[b * 3], w[a * 3 + 1] - w[b * 3 + 1], w[a * 3 + 2] - w[b * 3 + 2]);
    const bend = (a, b, c) => {
      const ux = w[a * 3] - w[b * 3], uy = w[a * 3 + 1] - w[b * 3 + 1], uz = w[a * 3 + 2] - w[b * 3 + 2];
      const vx = w[c * 3] - w[b * 3], vy = w[c * 3 + 1] - w[b * 3 + 1], vz = w[c * 3 + 2] - w[b * 3 + 2];
      const q = (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) + 1e-9);
      return 180 - Math.acos(clamp(q, -1, 1)) * 57.29578;
    };
    const palm = Math.max(d2(0, 9), 1.6 * d2(5, 17), 1);
    const dz = (p[4 * 3 + 2] - p[8 * 3 + 2]) * 0.3;   // the model estimates depth roughly, so it gets little weight
    const gap = Math.hypot(d2(4, 8), dz) / palm;
    let up = 0, curled = 0, reachIndex = 1;
    for (let f = 0; f < 4; f++) {
      const [m, q, t] = TIP[f], b = bend(m, q, t), reach = dw(t, 0) / (dw(q, 0) + 1e-9);
      if (f === 0) reachIndex = reach;
      if (b < 50 && reach > 1.12) up++;
      if (b > 60 && reach < 1.0) curled++;
    }
    const thumbOut = dw(4, 17) / (dw(2, 17) + 1e-9), thumbBend = bend(2, 3, 4);
    const thumb = thumbOut > 1.2 && thumbBend < 42;
    const fist = curled === 4 && dw(4, 5) / (dw(0, 9) + 1e-9) < 0.58;
    return { palm, gap, count: up + (thumb ? 1 : 0), fist, pinchable: !fist && reachIndex > 0.86 };
  }
  AR.features = features;

  /* ---------------- one hand ---------------- */
  class Hand {
    constructor(i) {
      this.i = i; this.id = 'hand' + i; this.kind = 'hand'; this.alive = false; this.down = false;
      this.p = new Float32Array(63); this.w = new Float32Array(63); this.lm = new Float32Array(63); this.show = new Float32Array(63);
      this.f = Array.from({ length: 63 }, () => new OneEuro(2.0, 9)); this.fx = new OneEuro(2.0, 11); this.fy = new OneEuro(2.0, 11);
      this.counts = []; this.kill();
    }
    kill() {
      this.alive = false; this.down = false; this.seen = 0; this.born = 0; this.gap = 1; this.near = 0; this.palm = 0; this.n = 0; this.off = 0; this.fist = false; this.fistN = 0; this.fistSince = 0;
      this.count = 0; this.countSince = 0; this.counts.length = 0; this.x = this.y = this.tx = this.ty = 0; this.speed = 0; this.alpha = 0; this.fresh = true;
      for (const f of this.f) f.reset(); this.fx.reset(); this.fy.reset();
    }
    update(d, now) {
      const dt = clamp((now - this.seen) / 1000, 0.008, 0.12), H = view.H;
      if (!this.alive) { this.kill(); this.alive = true; this.born = now; this.fresh = true; }
      for (let i = 0; i < 21; i++) {
        this.p[i * 3] = view.x(d.lm[i * 3]); this.p[i * 3 + 1] = view.y(d.lm[i * 3 + 1]); this.p[i * 3 + 2] = d.lm[i * 3 + 2] * view.vw * view.s;
      }
      this.w.set(d.wl);
      for (let i = 0; i < 63; i++) this.lm[i] = this.f[i].next(this.p[i] / H, dt) * H;
      const g = features(this.p, this.w);
      this.palm = this.palm ? this.palm + (g.palm - this.palm) * 0.35 : g.palm;
      this.gap = g.gap * g.palm / this.palm; this.near = clamp((0.95 - this.gap) / (0.95 - CFG.pinchOn), 0, 1);

      /* the point of the hand: midway between the thumb and index fingertips */
      const mx = (this.p[12] + this.p[24]) / 2, my = (this.p[13] + this.p[25]) / 2;
      if (!(this.down && this.gap > CFG.pinchHold)) {
        const ox = this.tx, oy = this.ty; this.tx = this.fx.next(mx / H, dt) * H; this.ty = this.fy.next(my / H, dt) * H;
        if (this.fresh) { this.x = this.tx; this.y = this.ty; this.show.set(this.lm); this.fresh = false; }
        else this.speed += (Math.hypot(this.tx - ox, this.ty - oy) / H / dt - this.speed) * 0.45;
      }

      /* fist */
      if (g.fist) this.fistN = Math.min(8, this.fistN + 1); else this.fistN = Math.max(0, this.fistN - 2);
      const fist = this.fist ? this.fistN > 1 : this.fistN >= 5; if (fist && !this.fist) this.fistSince = now; this.fist = fist;

      /* finger count: majority of the last seven frames */
      this.counts.push(g.fist ? 0 : g.count); if (this.counts.length > 7) this.counts.shift();
      const tally = [0, 0, 0, 0, 0, 0]; for (const c of this.counts) tally[c]++;
      let best = 0; for (let c = 1; c < 6; c++) if (tally[c] > tally[best]) best = c;
      const count = tally[best] >= 4 ? best : 0; if (count !== this.count) { this.count = count; this.countSince = now; }

      /* pinch with hysteresis */
      this.seen = now;
      if (!this.down) {
        this.n = g.pinchable && this.gap < CFG.pinchOn ? this.n + 1 : 0;
        if (this.n >= 2 || (this.n && this.gap < 0.16)) { this.down = true; this.off = 0; this.x = this.tx; this.y = this.ty; AR.stage.down(this, now); }
      } else {
        this.off = this.gap > CFG.pinchOff || this.fist ? this.off + 1 : 0;
        if (this.off >= 2 || (this.off && this.gap > 0.62)) { this.down = false; this.n = 0; this.cancel = this.fist || g.fist; AR.stage.up(this, now); this.cancel = false; }   // a pinch that turned into a fist does not count as a tap
      }
    }
    frame(now, dt) {
      const lost = now - this.seen;
      if (this.alive && lost > CFG.lostMs) { if (this.down) { this.down = false; AR.stage.up(this, now); } AR.stage.lost(this); this.kill(); return; }
      if (!this.alive) return;
      const k = 1 - Math.exp(-dt / 0.020); this.x += (this.tx - this.x) * k; this.y += (this.ty - this.y) * k;
      for (let i = 0; i < 63; i++) this.show[i] += (this.lm[i] - this.show[i]) * k;
      this.alpha += ((lost > 120 ? 0.35 : 1) - this.alpha) * (1 - Math.exp(-dt / 0.08));
    }
  }

  const hands = AR.hands = {
    list: [new Hand(0), new Hand(1)],
    /* res: [{ lm: 63 numbers as fractions of the frame, wl: 63 numbers in metres, score, label }] */
    feed(res, now) {
      const dets = res.map((d) => {
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < 21; i++) { const x = view.x(d.lm[i * 3]), y = view.y(d.lm[i * 3 + 1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        return { d, x: view.x(d.lm[27]), y: view.y(d.lm[28]), x0, y0, x1, y1, area: (x1 - x0) * (y1 - y0) };
      });
      /* The model sometimes sees a second, smaller hand inside a real one. Real hands are never nested like that. */
      if (dets.length === 2) {
        const [p, q] = dets, over = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)) * Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
        if (over > 0.55 * Math.min(p.area, q.area)) dets.splice(p.area >= q.area ? 1 : 0, 1);
      }
      const cost = (det, h) => (h.alive ? Math.hypot(det.x - h.lm[27], det.y - h.lm[28]) / view.H : 0.9 + ((h.i === 0) === (det.x < view.W / 2) ? 0 : 0.05));
      const [a, b] = this.list;
      if (dets.length === 1) (cost(dets[0], a) <= cost(dets[0], b) ? a : b).update(dets[0].d, now);
      else if (dets.length >= 2) {
        const straight = cost(dets[0], a) + cost(dets[1], b), cross = cost(dets[0], b) + cost(dets[1], a);
        const [p, q] = straight <= cross ? [a, b] : [b, a]; p.update(dets[0].d, now); q.update(dets[1].d, now);
      }
    },
    frame(now, dt) { for (const h of this.list) h.frame(now, dt); },
    any() { return this.list.some((h) => h.alive); },
  };

  /* ---------------- recognition ---------------- */
  async function unpack(b64) {
    const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }

  /* This code runs next to the model: in a worker or, if that is unavailable, on the page. */
  function landmarkerHost() {
    const g = globalThis, factory = g.ModuleFactory; let lm = null, last = 0;
    return {
      async init(wasm, model, cfg, make) {
        const url = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })), errors = [];
        for (const delegate of ['GPU', 'CPU']) {
          try {
            g.ModuleFactory = factory;
            lm = await g.MPVision.HandLandmarker.createFromOptions({ wasmBinaryPath: url }, {
              baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: 'VIDEO', numHands: 2,
              minHandDetectionConfidence: cfg.findHand, minHandPresenceConfidence: cfg.keepHand, minTrackingConfidence: cfg.keepHand });
            const c = make(); let ms = 0;
            for (let i = 0; i < 4; i++) { const t = performance.now(); lm.detectForVideo(c, ++last); ms = performance.now() - t; }
            if (delegate === 'GPU' && ms > cfg.slowGpuMs) { errors.push('GPU too slow: ' + ms.toFixed(0) + ' ms'); lm.close(); continue; }   // software GPU
            return { delegate, errors };
          } catch (e) { errors.push(delegate + ': ' + (e && e.message || e)); }
        }
        throw new Error(errors.join('; '));
      },
      detect(img, ts) {
        last = Math.max(last + 1, Math.round(ts)); const t = performance.now(), r = lm.detectForVideo(img, last), out = [], hd = r.handednesses || r.handedness || [];
        for (let i = 0; i < r.landmarks.length; i++) {
          const a = new Float32Array(63), b = new Float32Array(63);
          r.landmarks[i].forEach((p, k) => { a[k * 3] = p.x; a[k * 3 + 1] = p.y; a[k * 3 + 2] = p.z; }); r.worldLandmarks[i].forEach((p, k) => { b[k * 3] = p.x; b[k * 3 + 1] = p.y; b[k * 3 + 2] = p.z; });
          out.push({ lm: a, wl: b, score: hd[i] ? hd[i][0].score : 1, label: hd[i] ? hd[i][0].categoryName : '' });
        }
        return { out, ms: performance.now() - t };
      },
    };
  }

  const T = AR.tracker = {
    mode: '', delegate: '', ms: 0, fps: 0, busy: false, video: null, running: false, stamp: 0,
    async load(status) {
      const V = AR.vendor; status('Unpacking the model');
      const [code, wasm, model] = await Promise.all([unpack(V.code), unpack(V.wasm), unpack(V.model)]); V.code = V.wasm = V.model = null;
      const text = new TextDecoder().decode(code); status('Starting hand tracking');
      try { await this.inWorker(text, wasm, model); } catch (e) { console.warn('The worker did not start, tracking on the page:', e); await this.inPage(text, wasm, model); }
    },
    inWorker(text, wasm, model) {
      return new Promise((ok, fail) => {
        const main = `;const host=(${landmarkerHost.toString()})();onmessage=async(e)=>{const m=e.data;if(m.t==='init'){try{const r=await host.init(m.wasm,m.model,m.cfg,()=>new OffscreenCanvas(320,240).getContext('2d').canvas);postMessage({t:'ready',r})}catch(x){postMessage({t:'fail',m:String(x&&x.message||x)})}}else{let r={out:[],ms:0};try{r=host.detect(m.img,m.ts)}catch(x){r.err=String(x&&x.message||x)}m.img.close&&m.img.close();postMessage({t:'res',r,ts:m.ts},r.out.flatMap(h=>[h.lm.buffer,h.wl.buffer]))}};`;
        const w = new Worker(URL.createObjectURL(new Blob([text, main], { type: 'text/javascript' })));
        const timer = setTimeout(() => { w.terminate(); fail(new Error('the worker did not answer within 40 s')); }, 40000);
        w.onerror = (e) => { clearTimeout(timer); w.terminate(); fail(new Error(e.message || 'worker error')); };
        w.onmessage = (e) => {
          const m = e.data;
          if (m.t === 'ready') { clearTimeout(timer); this.mode = 'worker'; this.delegate = m.r.delegate; this.worker = w; w.onerror = (x) => console.error(x.message); ok(); }
          else if (m.t === 'fail') { clearTimeout(timer); w.terminate(); fail(new Error(m.m)); }
          else { this.busy = false; if (m.r.err) console.warn(m.r.err); this.result(m.r); }
        };
        w.postMessage({ t: 'init', wasm, model, cfg: CFG });
      });
    },
    async inPage(text, wasm, model) {
      const s = document.createElement('script'); s.textContent = text; document.head.appendChild(s);
      this.host = landmarkerHost(); const r = await this.host.init(wasm, model, CFG, () => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; c.getContext('2d'); return c; });
      this.mode = 'page'; this.delegate = r.delegate;
    },
    result(r) {
      const now = performance.now(); this.ms += (r.ms - this.ms) * 0.15;
      if (this.stamp) this.fps += (1000 / Math.max(1, now - this.stamp) - this.fps) * 0.08; this.stamp = now;
      hands.feed(r.out, now); if (this.pending) { this.pending = false; this.grab(); }
    },
    follow(video) {
      this.video = video; this.running = true;
      const next = () => {
        if (!this.running) return;
        if (this.busy) this.pending = true; else this.grab();
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(next); else requestAnimationFrame(next);
      };
      next();
    },
    async grab() {
      const v = this.video; if (!v || v.readyState < 2 || this.busy) return; this.busy = true; const ts = performance.now();
      try {
        if (this.worker) { const img = typeof VideoFrame === 'function' ? new VideoFrame(v, { timestamp: ts * 1000 }) : await createImageBitmap(v); this.worker.postMessage({ t: 'frame', img, ts }, [img]); }
        else { const r = this.host.detect(v, ts); this.busy = false; this.result(r); }
      } catch (e) { this.busy = false; if (!this.warned) { this.warned = true; console.warn('Frame not recognised:', e); } }
    },
    stop() { this.running = false; },
  };
})();
