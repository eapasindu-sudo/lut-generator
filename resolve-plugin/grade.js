// Builds the CopyCat node tree as a .drx grade using the vendored MIT DRX codec
// (from samuelgursky/davinci-resolve-mcp — see vendor/LICENSE-davinci-resolve-mcp.txt).
const generator = require('./vendor/drx-codec/drx-generator.js');

// --- hue-axis HSL curve canonicalisation -------------------------------------------
// Port of canonicalizeHueAxisPoints from davinci-resolve-mcp (MIT). Resolve only renders
// hue-axis curves written in its own bezier "cage" layout and can crash on malformed
// ones, so we only ever emit band-centred bumps (k/6) that this layout covers, and we
// refuse anything else instead of passing it through.
const HW = 1 / 12;
function canonHue(points) {
  const bumps = points.filter(p => p.y !== 0.5).sort((a, b) => a.x - b.x);
  if (!bumps.length) return null;
  const okCentre = b => b.x >= 1 / 8 && b.x <= 7 / 8 && Math.abs(b.x * 6 - Math.round(b.x * 6)) < 1e-6;
  if (!bumps.every(okCentre) || bumps.length > 2) throw new Error('unsupported hue curve geometry');
  if (bumps.length === 2 && bumps[1].x - bumps[0].x < 1 / 3 - 1e-9) throw new Error('hue bands too close');
  if (bumps.length === 1) {
    const { x, y } = bumps[0];
    const TDX = 0.04623, TY = 0.5 + 0.72264 * (y - 0.5);
    const anchors = [1 / 6, 1 / 2, 5 / 6].filter(ax => Math.abs(ax - x) > HW + 1e-9);
    const above = anchors.filter(ax => ax > x).sort((a, b) => a - b);
    const below = anchors.filter(ax => ax < x).sort((a, b) => a - b);
    const out = [{ x: x - 1, y }, { x: x + TDX - 1, y: TY }, { x: x + HW - 1, y: 0.5 }];
    above.forEach((ax, i) => { out.push({ x: ax - 1, y: 0.5 }); if (i === above.length - 1) out.push({ x: ax - 1, y: 0.5 }); });
    const core = [...below.map(ax => ({ x: ax, y: 0.5 })), { x: x - HW, y: 0.5 }, { x: x - HW, y }, { x, y }, { x: x + HW, y }, { x: x + HW, y: 0.5 }, ...above.map(ax => ({ x: ax, y: 0.5 }))];
    out.push(...core, { ...core[core.length - 1] });
    below.forEach(ax => out.push({ x: ax + 1, y: 0.5 }));
    out.push({ x: x - HW + 1, y: 0.5 }, { x: x - TDX + 1, y: TY }, { x: x + 1, y });
    return out;
  }
  // two bands (layout live-verified upstream with bumps at 1/3 and 2/3)
  const ANCHORS6 = [0, 1 / 6, 1 / 3, 1 / 2, 2 / 3, 5 / 6];
  const near = (a, b) => Math.abs(a - b) <= HW + 1e-9;
  const anchors = ANCHORS6.filter(ax => !bumps.some(b => near(ax, b.x) || near(ax + 1, b.x) || near(ax - 1, b.x)));
  const [first, last] = bumps, out = [];
  const slope = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, { x: x1, y: y1 }];
  out.push(...slope(last.x - 1, last.y, last.x + HW - 1, 0.5));
  for (const ax of anchors.filter(a => a > last.x + HW)) out.push({ x: ax - 1, y: 0.5 });
  for (const ax of anchors.filter(a => a < first.x - HW)) { out.push({ x: ax, y: 0.5 }); if (ax === 0) out.push({ x: ax, y: 0.5 }); }
  out.push({ x: first.x - HW, y: 0.5 }, { x: first.x - HW, y: first.y }, { x: first.x, y: first.y });
  const gap = anchors.filter(a => a > first.x && a < last.x);
  const from = { x: first.x + HW, y: first.y }, to = { x: last.x - HW, y: last.y };
  out.push(from);
  if (gap.length) { out.push({ x: (from.x + gap[0]) / 2, y: (from.y + 0.5) / 2 }); gap.forEach(ax => out.push({ x: ax, y: 0.5 })); out.push({ x: (gap[gap.length - 1] + to.x) / 2, y: (0.5 + to.y) / 2 }); }
  else out.push({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  out.push(to, { x: last.x, y: last.y }, { x: last.x + HW, y: last.y }, { x: last.x + HW, y: 0.5 });
  for (const ax of anchors.filter(a => a > last.x + HW)) out.push({ x: ax, y: 0.5 });
  for (const ax of anchors.filter(a => a < first.x - HW)) { out.push({ x: ax + 1, y: 0.5 }); if (ax === 0) out.push({ x: ax + 1, y: 0.5 }); }
  out.push(...slope(first.x - HW + 1, 0.5, first.x + 1, first.y));
  return out;
}

const finite = v => typeof v === 'number' && Number.isFinite(v);
function sanitize(nodes) {
  return nodes.map(n => {
    if (!n.params) return { label: n.label, params: null };
    const p = JSON.parse(JSON.stringify(n.params));
    if (p.customCurves) for (const k of Object.keys(p.customCurves)) {
      p.customCurves[k] = p.customCurves[k].filter(q => finite(q.x) && finite(q.y)).map(q => ({ x: Math.min(1, Math.max(0, q.x)), y: Math.min(1, Math.max(0, q.y)) }));
    }
    if (p.hslCurves && p.hslCurves.hueVsSat) {
      const c = canonHue(p.hslCurves.hueVsSat);
      if (c) p.hslCurves.hueVsSat = c; else delete p.hslCurves.hueVsSat;
    }
    if (finite(p.saturation)) p.saturation = Math.min(100, Math.max(0, p.saturation)); else delete p.saturation;
    return { label: n.label, params: p };
  });
}

async function buildDRX(nodes, meta = {}) {
  const clean = sanitize(nodes);
  const connections = clean.slice(1).map((_, i) => ({ from: i + 1, to: i + 2 }));
  return generator.generateMultiNodeDRX(clean, connections, {
    label: meta.label || 'CopyCat', width: meta.width || 1920, height: meta.height || 1080,
  });
}

module.exports = { buildDRX, canonHue };
