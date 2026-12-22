/*
  poses.js: a simple 21-point hand model (same numbering as in MediaPipe).
  Used for the drawn hints and for testing gestures without a camera.
  Unit of length: from the wrist to the base of the middle finger. The y axis points up, the thumb is on the left.
*/
(function () {
  'use strict';
  const AR = window.AR = window.AR || {};
  const open = [
    [0, 0, 0], [-0.26, 0.16, -0.05], [-0.47, 0.38, -0.08], [-0.66, 0.60, -0.10], [-0.82, 0.80, -0.12],
    [-0.26, 0.92, 0], [-0.34, 1.30, -0.02], [-0.38, 1.53, -0.04], [-0.41, 1.74, -0.06],
    [0, 1.0, 0], [0, 1.42, 0], [0, 1.68, -0.02], [0.01, 1.91, -0.04],
    [0.22, 0.94, 0], [0.28, 1.33, 0], [0.32, 1.57, -0.02], [0.35, 1.78, -0.04],
    [0.42, 0.80, 0.02], [0.54, 1.07, 0.02], [0.62, 1.25, 0], [0.69, 1.42, -0.02]];
  const pinch = [
    [0, 0, 0], [-0.24, 0.18, -0.08], [-0.44, 0.44, -0.14], [-0.56, 0.73, -0.20], [-0.61, 1.0, -0.25],
    [-0.26, 0.92, 0], [-0.46, 1.24, -0.10], [-0.60, 1.20, -0.20], [-0.64, 1.04, -0.25],
    [0, 1.0, 0], [-0.02, 1.40, -0.05], [-0.04, 1.64, -0.10], [-0.06, 1.84, -0.15],
    [0.22, 0.94, 0], [0.25, 1.33, -0.03], [0.27, 1.57, -0.07], [0.28, 1.78, -0.10],
    [0.42, 0.80, 0.02], [0.52, 1.07, 0], [0.58, 1.25, -0.03], [0.63, 1.42, -0.06]];
  const fist = [
    [0, 0, 0], [-0.22, 0.18, -0.08], [-0.38, 0.42, -0.15], [-0.33, 0.66, -0.25], [-0.12, 0.74, -0.30],
    [-0.26, 0.92, 0], [-0.28, 1.06, -0.28], [-0.25, 0.84, -0.34], [-0.22, 0.68, -0.24],
    [0, 1.0, 0], [0, 1.12, -0.30], [0, 0.86, -0.36], [0.01, 0.68, -0.26],
    [0.22, 0.94, 0], [0.24, 1.04, -0.28], [0.22, 0.80, -0.34], [0.20, 0.64, -0.24],
    [0.42, 0.80, 0.02], [0.45, 0.90, -0.22], [0.41, 0.70, -0.28], [0.37, 0.56, -0.20]];

  function fingers(n) {               // n raised fingers, starting with the index; 5: the whole palm
    if (n >= 5) return open;
    const out = fist.map((p) => p.slice());
    for (let f = 0; f < n; f++) for (let j = 0; j < 4; j++) out[5 + f * 4 + j] = open[5 + f * 4 + j].slice();
    return out;
  }
  const mix = (a, b, t) => a.map((p, i) => p.map((v, k) => v + (b[i][k] - v) * t));
  /* Place a hand on the screen: the pinch point (midway between tips 4 and 8) lands at (x, y). */
  function place(pose, x, y, size, angle, flip) {
    const c = Math.cos(angle || 0), s = Math.sin(angle || 0), k = flip ? -1 : 1, ax = (pose[4][0] + pose[8][0]) / 2, ay = (pose[4][1] + pose[8][1]) / 2;
    return pose.map((p) => { const u = (p[0] - ax) * k * size, v = -(p[1] - ay) * size; return [x + u * c - v * s, y + u * s + v * c, p[2] * size]; });
  }
  AR.poses = { open, pinch, fist, fingers, mix, place };
  AR.BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
})();
