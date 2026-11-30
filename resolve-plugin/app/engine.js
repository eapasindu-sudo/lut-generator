// ===== CopyCat engine: reference analysis -> editable Resolve node recipe =====
// Works on display-referred Rec.709 pixels (Float32 RGB triplets, 0..1).
// Depends on Core (core.js).
const Engine = (() => {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const LUMA = [0.2126, 0.7152, 0.0722];
  const luma = (r, g, b) => LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
  const XS = [0.06, 0.16, 0.28, 0.4, 0.52, 0.64, 0.76, 0.88]; // curve control points
  const ZONES = [0.1, 0.3, 0.5, 0.7, 0.9];                       // lum-vs-sat points
  // hue bands Resolve renders safely on the hue axis (band-centred, live-verified layout)
  const BANDS = [['yellow', 1 / 6], ['green', 1 / 3], ['cyan', 1 / 2], ['blue', 2 / 3], ['magenta', 5 / 6]].map(([key, x]) => ({ key, x, hsv: x * 360 }));
  // at most two bumps, >= 1/3 apart (the multi-band layout verified in Resolve)
  function pickBands(list) {
    const c = list.filter(b => Math.abs(b.g - 1) > 0.04).sort((a, b) => Math.abs(b.g - 1) - Math.abs(a.g - 1));
    if (!c.length) return [];
    const first = c[0], second = c.slice(1).find(b => Math.abs(b.x - first.x) >= 1 / 3 - 1e-9);
    return second ? [first, second] : [first];
  }

  function hsvHue(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (d < 1e-6) return -1;
    let h = mx === r ? (g - b) / d : mx === g ? 2 + (b - r) / d : 4 + (r - g) / d;
    return ((h * 60) + 360) % 360;
  }
  const chroma = (r, g, b) => { const t = Core.toLab(r, g, b, [0, 0, 0]); return Math.hypot(t[1], t[2]); };

  // ideal look = statistical style transfer applied to the neutral frame
  function makeIdeal(model, neutral, p) {
    const out = new Float32Array(neutral.length), o = [0, 0, 0];
    const fn = Core.transform(model, 'rec709', 0, p);
    for (let i = 0; i < neutral.length; i += 3) { fn(neutral[i], neutral[i + 1], neutral[i + 2], o); out[i] = o[0]; out[i + 1] = o[1]; out[i + 2] = o[2]; }
    return out;
  }

  // per-luma-bin mean RGB of `img`, binned by luma of `key`
  function binMeans(key, img, bins) {
    const s = Array.from({ length: bins }, () => [0, 0, 0, 0]);
    for (let i = 0; i < key.length; i += 3) {
      const k = Math.min(bins - 1, Math.floor(luma(key[i], key[i + 1], key[i + 2]) * bins));
      const b = s[k]; b[0] += img[i]; b[1] += img[i + 1]; b[2] += img[i + 2]; b[3]++;
    }
    return s.map(b => b[3] > 20 ? [b[0] / b[3], b[1] / b[3], b[2] / b[3], b[3]] : null);
  }
  // sample a binned function at x with linear interpolation; holes filled from neighbours
  function binFn(arr, bins) {
    const xs = [], ys = [];
    arr.forEach((v, k) => { if (v != null) { xs.push((k + 0.5) / bins); ys.push(v); } });
    return x => {
      if (!xs.length) return 0;
      if (x <= xs[0]) return ys[0]; if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
      let j = 1; while (xs[j] < x) j++;
      const t = (x - xs[j - 1]) / (xs[j] - xs[j - 1]); return ys[j - 1] * (1 - t) + ys[j] * t;
    };
  }

  function chromaByZone(key, img) {
    const s = ZONES.map(() => [0, 0]); let tot = 0, n = 0;
    for (let i = 0; i < key.length; i += 9) {
      const c = chroma(img[i], img[i + 1], img[i + 2]); tot += c; n++;
      const L = luma(key[i], key[i + 1], key[i + 2]);
      ZONES.forEach((z, k) => { const w = Math.max(0, 1 - Math.abs(L - z) / 0.2); s[k][0] += w * c; s[k][1] += w; });
    }
    return { global: tot / n, zones: s.map(v => v[1] > 5 ? v[0] / v[1] : null) };
  }
  function chromaByBand(key, img) {
    const s = BANDS.map(() => [0, 0]);
    for (let i = 0; i < key.length; i += 6) {
      const h = hsvHue(key[i], key[i + 1], key[i + 2]); if (h < 0) continue;
      const c0 = chroma(key[i], key[i + 1], key[i + 2]); if (c0 < 0.03) continue;
      BANDS.forEach((b, k) => { const d = Math.abs(((h - b.hsv + 540) % 360) - 180); if (d < 30) { s[k][0] += chroma(img[i], img[i + 1], img[i + 2]); s[k][1]++; } });
    }
    return s.map(v => v[1] > 40 ? v[0] / v[1] : null);
  }

  // ---------- initial recipe from analysis ----------
  function initialRecipe(neutral, ideal, opts) {
    // tone: grey mapping measured from the ideal image (luma bins of neutral -> luma of ideal)
    const BINS = 24;
    const lin = binMeans(neutral, neutral, BINS), lout = binMeans(neutral, ideal, BINS);
    const inL = binFn(lin.map(v => v && luma(v[0], v[1], v[2])), BINS);
    const outY = binFn(lout.map(v => v && luma(v[0], v[1], v[2])), BINS);
    const outR = binFn(lout.map(v => v && v[0]), BINS), outG = binFn(lout.map(v => v && v[1]), BINS), outB = binFn(lout.map(v => v && v[2]), BINS);
    const yPts = XS.map(x => ({ x, y: clamp(outY(x), 0.002, 0.998) }));
    monotone(yPts);
    // colour curves operate after the Y curve: input there is the new luma
    const rgb = { r: [], g: [], b: [] };
    XS.map(x => ({ x, yv: clamp(outY(x), 0, 1) })).forEach(({ x, yv }) => {
      rgb.r.push({ x: yv, y: clamp(outR(x), 0, 1) }); rgb.g.push({ x: yv, y: clamp(outG(x), 0, 1) }); rgb.b.push({ x: yv, y: clamp(outB(x), 0, 1) });
    });
    // after RGB curves the neutral axis carries the tint but chroma is unchanged -> SAT node fixes chroma
    const cN = chromaByZone(neutral, neutral), cI = chromaByZone(neutral, ideal);
    const sat = clamp(cI.global / Math.max(cN.global, 1e-4), 0.2, 2);
    const lumVsSat = ZONES.map((z, k) => {
      if (cN.zones[k] == null || cI.zones[k] == null) return { x: z, g: 1 };
      return { x: z, g: clamp((cI.zones[k] / Math.max(cN.zones[k], 1e-4)) / sat, 0.4, 1.8) };
    });
    let hueSat = null;
    if (opts.hueBands) {
      const bN = chromaByBand(neutral, neutral), bI = chromaByBand(neutral, ideal);
      hueSat = pickBands(BANDS.map((b, k) => ({ ...b, g: bN[k] && bI[k] ? clamp((bI[k] / bN[k]) / sat, 0.4, b.key === 'yellow' ? 1.25 : 1.5) : 1 })));
    }
    return { y: yPts, rgb, sat, lumVsSat, hueSat, xs: XS };
  }

  function monotone(pts) { for (let i = 1; i < pts.length; i++) pts[i].y = Math.max(pts[i].y, pts[i - 1].y + 0.002); pts.forEach(p => p.y = clamp(p.y, 0, 1)); }

  // ---------- refinement from a frame Resolve actually rendered ----------
  function refine(recipe, neutral, ideal, rendered, opts) {
    const r = JSON.parse(JSON.stringify(recipe));
    const BINS = 16;
    // tonal / tint error in bins of the IDEAL image's luma, applied at the RGB-curve inputs
    const mi = binMeans(ideal, ideal, BINS), mr = binMeans(ideal, rendered, BINS);
    const err = [0, 1, 2].map(c => binFn(mi.map((v, k) => v && mr[k] ? v[c] - mr[k][c] : null), BINS));
    const gain = 0.85;
    ['r', 'g', 'b'].forEach((ch, c) => r.rgb[ch].forEach(p => { p.y = clamp(p.y + gain * err[c](p.y), 0, 1); }));
    ['r', 'g', 'b'].forEach(ch => monotone(r.rgb[ch]));
    // saturation
    const cR = chromaByZone(neutral, rendered), cI = chromaByZone(neutral, ideal);
    r.sat = clamp(r.sat * Math.pow(cI.global / Math.max(cR.global, 1e-4), 0.9), 0.2, 2);
    r.lumVsSat.forEach((z, k) => { if (cR.zones[k] && cI.zones[k]) z.g = clamp(z.g * Math.pow((cI.zones[k] / cR.zones[k]) / (cI.global / cR.global), 0.8), 0.4, 1.8); });
    if (r.hueSat) {
      const bR = chromaByBand(neutral, rendered), bI = chromaByBand(neutral, ideal);
      r.hueSat.forEach(b => { const k = BANDS.findIndex(x => x.key === b.key); if (bR[k] && bI[k]) b.g = clamp(b.g * Math.pow((bI[k] / bR[k]) / (cI.global / cR.global), 0.8), 0.4, b.key === 'yellow' ? 1.25 : 1.5); });
    }
    return r;
  }

  function error(a, b) { let e = 0; for (let i = 0; i < a.length; i++) e += Math.abs(a[i] - b[i]); return e / a.length * 255; }

  // ---------- recipe -> node list for the DRX generator ----------
  // Saturation in the Primaries panel: 50 = unity. Sat-axis HSL curves: y = 1 - gain/2.
  function nodes(recipe, opts) {
    const ys = g => clamp(1 - g / 2, 0.05, 0.95);
    const hsl = { lumVsSat: recipe.lumVsSat.map(z => ({ x: z.x, y: ys(z.g) })) };
    const hueBumps = (recipe.hueSat || []).filter(b => Math.abs(b.g - 1) > 0.04).map(b => ({ x: b.x, y: ys(b.g) }));
    const list = [
      { label: 'INPUT', params: null },
      { label: 'EXPOSURE', params: null },
      { label: 'BALANCE', params: null },
      { label: 'CONTRAST', params: { customCurves: { y: [{ x: 0, y: 0 }, ...recipe.y, { x: 1, y: 1 }] } } },
      { label: 'COLOR', params: { customCurves: { r: [{ x: 0, y: 0 }, ...recipe.rgb.r, { x: 1, y: 1 }], g: [{ x: 0, y: 0 }, ...recipe.rgb.g, { x: 1, y: 1 }], b: [{ x: 0, y: 0 }, ...recipe.rgb.b, { x: 1, y: 1 }] } } },
      { label: 'SAT', params: { saturation: +(50 * recipe.sat).toFixed(2), hslCurves: hsl, hslCurveMeta: { lumVsSat: 2 } } },
    ];
    if (hueBumps.length) list.push({ label: 'HUE', params: { hslCurves: { hueVsSat: hueBumps }, hslCurveMeta: { hueVsSat: 2 } } });
    list.push({ label: 'SKIN', params: null }, { label: 'LOOK', params: null });
    return list;
  }

  // simple preview of a recipe (used for offline tests and the panel preview):
  // approximates Resolve's custom curves (monotone spline) + saturation + lum-vs-sat
  function curveFn(pts) {
    const P = pts.slice().sort((a, b) => a.x - b.x);
    return x => { if (x <= P[0].x) return P[0].y; for (let i = 1; i < P.length; i++) if (x <= P[i].x) { const t = (x - P[i - 1].x) / (P[i].x - P[i - 1].x); return P[i - 1].y + (P[i].y - P[i - 1].y) * t; } return P[P.length - 1].y; };
  }
  function simulate(recipe, img) {
    const fy = curveFn([{ x: 0, y: 0 }, ...recipe.y, { x: 1, y: 1 }]);
    const fr = curveFn([{ x: 0, y: 0 }, ...recipe.rgb.r, { x: 1, y: 1 }]), fg = curveFn([{ x: 0, y: 0 }, ...recipe.rgb.g, { x: 1, y: 1 }]), fb = curveFn([{ x: 0, y: 0 }, ...recipe.rgb.b, { x: 1, y: 1 }]);
    const lz = curveFn(recipe.lumVsSat.map(z => ({ x: z.x, y: z.g })));
    const out = new Float32Array(img.length);
    for (let i = 0; i < img.length; i += 3) {
      let r = img[i], g = img[i + 1], b = img[i + 2];
      const Y = luma(r, g, b), Y2 = fy(Y), k = Y > 1e-4 ? Y2 / Y : 1; // luma curve keeps ratios
      r = clamp(r * k, 0, 1); g = clamp(g * k, 0, 1); b = clamp(b * k, 0, 1);
      r = fr(r); g = fg(g); b = fb(b);
      const L = luma(r, g, b), s = recipe.sat * lz(L);
      out[i] = clamp(L + (r - L) * s, 0, 1); out[i + 1] = clamp(L + (g - L) * s, 0, 1); out[i + 2] = clamp(L + (b - L) * s, 0, 1);
    }
    return out;
  }

    // ================= PowerGrade mode: ASC CDL on one node at the end of the user's tree =================
  // out = clamp(in*slope + offset) ^ power, then saturation around Rec.709 luma (ASC CDL).
  function applyCDL(px, c) {
    const o = new Float32Array(px.length);
    for (let i = 0; i < px.length; i += 3) {
      const v = [0, 1, 2].map(k => Math.pow(clamp(px[i + k] * c.slope[k] + c.offset[k], 0, 1), c.power[k]));
      const L = luma(v[0], v[1], v[2]);
      for (let k = 0; k < 3; k++) o[i + k] = clamp(L + (v[k] - L) * c.sat, 0, 1);
    }
    return o;
  }
  // fit slope/offset/power per channel on near-neutral pixels, saturation on all pixels
  function fitCDL(src, target) {
    const BINS = 24, cdl = { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], sat: 1 };
    for (let k = 0; k < 3; k++) {
      const sx = new Float64Array(BINS), sy = new Float64Array(BINS), n = new Float64Array(BINS);
      for (let i = 0; i < src.length; i += 3) {
        const c = Math.max(src[i], src[i + 1], src[i + 2]) - Math.min(src[i], src[i + 1], src[i + 2]);
        const w = c < 0.08 ? 1 : c < 0.2 ? 0.25 : 0.05;
        const b = Math.min(BINS - 1, Math.floor(src[i + k] * BINS));
        sx[b] += w * src[i + k]; sy[b] += w * target[i + k]; n[b] += w;
      }
      const pts = []; for (let b = 0; b < BINS; b++) if (n[b] > 3) pts.push([sx[b] / n[b], sy[b] / n[b], Math.sqrt(n[b])]);
      if (pts.length < 3) continue;
      let best = null;
      for (let p = 0.45; p <= 2.0001; p += 0.01) {
        // linear least squares of y^(1/p) = s*x + o
        let W = 0, X = 0, Y = 0, XX = 0, XY = 0;
        for (const [x, y, w] of pts) { const t = Math.pow(Math.max(y, 1e-5), 1 / p); W += w; X += w * x; Y += w * t; XX += w * x * x; XY += w * x * t; }
        const den = W * XX - X * X; if (Math.abs(den) < 1e-12) continue;
        const s = clamp((W * XY - X * Y) / den, 0.3, 3), o = clamp((Y - s * X) / W, -0.3, 0.3);
        let e = 0; for (const [x, y, w] of pts) e += w * (Math.pow(clamp(s * x + o, 0, 1), p) - y) ** 2;
        if (!best || e < best.e) best = { e, s, o, p };
      }
      if (best) { cdl.slope[k] = best.s; cdl.offset[k] = best.o; cdl.power[k] = best.p; }
    }
    const t = applyCDL(src, { ...cdl, sat: 1 });
    const cT = chromaByZone(t, t).global, cI = chromaByZone(t, target).global;
    cdl.sat = clamp(cI / Math.max(cT, 1e-4), 0.3, 2);
    return cdl;
  }
  // after Resolve rendered `rendered` with `cdl`, aim the model at target + (model - rendered)
  function refineCDL(cdl, src, target, rendered) {
    const model = applyCDL(src, cdl), aim = new Float32Array(target.length);
    for (let i = 0; i < aim.length; i++) aim[i] = clamp(target[i] + 0.85 * (model[i] - rendered[i]), 0, 1);
    return fitCDL(src, aim);
  }

  // ================= PowerGrade node optimisation (Gauss-Newton on image statistics) =================
  function zoneMask(img) {
    const n = img.length / 3, L = new Float32Array(n);
    for (let i = 0; i < n; i++) L[i] = luma(img[3 * i], img[3 * i + 1], img[3 * i + 2]);
    const s = Array.from(L).sort((a, b) => a - b), q = [0.2, 0.45, 0.7, 0.9].map(t => s[Math.floor(t * (n - 1))]);
    const m = new Uint8Array(n); for (let i = 0; i < n; i++) { let z = 0; while (z < 4 && L[i] > q[z]) z++; m[i] = z; }
    return m;
  }
  function features(img, mask) {
    const Z = 5, sum = new Float64Array(Z * 3), cnt = new Float64Array(Z); let ch = 0;
    for (let i = 0, j = 0; i < img.length; i += 3, j++) {
      const z = mask[j]; sum[3 * z] += img[i]; sum[3 * z + 1] += img[i + 1]; sum[3 * z + 2] += img[i + 2]; cnt[z]++;
      if ((j & 7) === 0) ch += chroma(img[i], img[i + 1], img[i + 2]);
    }
    const f = []; for (let z = 0; z < Z; z++) for (let c = 0; c < 3; c++) f.push(cnt[z] ? sum[3 * z + c] / cnt[z] : 0);
    f.push(3 * ch / Math.ceil(img.length / 24));
    return f;
  }
  // solve (JᵀJ + λ diag) Δ = Jᵀ r ; J is m×n (array of rows)
  function lmStep(J, r, lambda) {
    const n = J[0].length, A = Array.from({ length: n }, () => new Float64Array(n + 1));
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) { let v = 0; for (let k = 0; k < J.length; k++) v += J[k][a] * J[k][b]; A[a][b] = v; }
      let v = 0; for (let k = 0; k < J.length; k++) v += J[k][a] * r[k]; A[a][n] = v;
      A[a][a] += lambda * (A[a][a] + 1e-6);
    }
    for (let c = 0; c < n; c++) {
      let p = c; for (let k = c + 1; k < n; k++) if (Math.abs(A[k][c]) > Math.abs(A[p][c])) p = k;
      [A[c], A[p]] = [A[p], A[c]]; if (Math.abs(A[c][c]) < 1e-12) continue;
      for (let k = 0; k < n; k++) if (k !== c) { const t = A[k][c] / A[c][c]; for (let j = c; j <= n; j++) A[k][j] -= t * A[c][j]; }
    }
    return A.map((row, c) => Math.abs(row[c]) < 1e-12 ? 0 : row[n] / row[c]);
  }

  return { makeIdeal, initialRecipe, refine, nodes, error, simulate, applyCDL, fitCDL, refineCDL, zoneMask, features, lmStep };
})();
if (typeof module !== 'undefined') module.exports = Engine;
