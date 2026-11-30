{
const $ = id => document.getElementById(id);
const api = window.resolveApi;
const st = { refs: [], busy: false, cancel: false, graded: false };
const SPACE_NAMES = { slog3: 'SLog3_SGamut3Cine', cineon: 'Cineon709' };

// ---------- settings ----------
let saved = {}; try { saved = JSON.parse(localStorage.getItem('copycat') || '{}'); } catch (e) {}
['space', 'exp', 'strength', 'passes'].forEach(k => { if (saved[k] != null) $(k).value = saved[k]; });
['skin', 'hue', 'live'].forEach(k => { if (saved[k] != null) $(k).checked = saved[k]; });
function persist() { try { localStorage.setItem('copycat', JSON.stringify({ space: $('space').value, exp: $('exp').value, strength: $('strength').value, passes: $('passes').value, skin: $('skin').checked, hue: $('hue').checked, live: $('live').checked })); } catch (e) {} }
function syncLabels() {
  $('expRow').hidden = $('space').value === 'rec709';
  $('expV').textContent = (+$('exp').value).toFixed(1);
  $('strV').textContent = $('strength').value;
  $('passV').textContent = $('passes').value;
}
['space', 'exp', 'strength', 'passes', 'skin', 'hue', 'live'].forEach(id => $(id).addEventListener('input', () => { syncLabels(); persist(); }));
syncLabels();

const status = (t, err) => { $('status').textContent = t; $('status').classList.toggle('err', !!err); };

// ---------- references ----------
$('pickRef').addEventListener('click', () => $('refFile').click());
$('refFile').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  for (const f of files) { try { st.refs.push({ name: f.name, url: URL.createObjectURL(f), bmp: await createImageBitmap(f) }); } catch (err) { status('Image eka open karanna bari una: ' + f.name, true); } }
  drawRefs();
});
function drawRefs() {
  $('refThumbs').innerHTML = '';
  st.refs.forEach((r, i) => {
    const d = document.createElement('div'); const im = document.createElement('img'); im.src = r.url; im.alt = '';
    const b = document.createElement('button'); b.textContent = '×'; b.setAttribute('aria-label', 'Remove');
    b.addEventListener('click', () => { st.refs.splice(i, 1); drawRefs(); });
    d.append(im, b); $('refThumbs').append(d);
  });
  $('refName').textContent = st.refs.length ? (st.refs.length === 1 ? st.refs[0].name : st.refs.length + ' references') : 'JPEG or PNG';
  $('create').disabled = !st.refs.length || st.busy;
  if (st.refs.length && !st.busy) status('Ready. Playhead eka clip eka uda thiyala Create Grade karanna.');
}

// ---------- pixels ----------
function pixelsOf(bmp, maxSide, w, h) {
  if (!w) { const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height)); w = Math.max(1, Math.round(bmp.width * k)); h = Math.max(1, Math.round(bmp.height * k)); }
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bmp, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data;
  const o = new Float32Array(w * h * 3); for (let i = 0, j = 0; i < d.length; i += 4) { o[j++] = d[i] / 255; o[j++] = d[i + 1] / 255; o[j++] = d[i + 2] / 255; }
  return { px: o, w, h };
}
const bmpOf = bytes => createImageBitmap(new Blob([bytes], { type: 'image/png' }));
function concat(list) { const n = list.reduce((a, b) => a + b.length, 0), o = new Float32Array(n); let k = 0; list.forEach(a => { o.set(a, k); k += a.length; }); return o; }

// ---------- progress ----------
function progress(p, step) { $('pct').textContent = Math.round(p) + '%'; $('barFill').style.width = p + '%'; if (step) $('step').textContent = step; }
function checkCancel() { if (st.cancel) throw new Error('__cancel__'); }
$('cancel').addEventListener('click', () => { st.cancel = true; $('step').textContent = 'Cancel karanawa…'; });

// ---------- main flow ----------
$('create').addEventListener('click', async () => {
  if (st.busy || !st.refs.length) return;
  st.busy = true; st.cancel = false; $('create').disabled = true; $('overlay').hidden = false; progress(2, 'Resolve ekata connect wenawa…');
  const space = $('space').value, exp = +$('exp').value;
  try {
    let lutText = null, lutName = null;
    if (space !== 'rec709') {
      const lut = Core.makeLUT(33, (r, g, b, o) => Core.decode(r, g, b, space, exp, o));
      lutName = `CopyCat_${SPACE_NAMES[space]}_${exp >= 0 ? 'p' : 'm'}${Math.abs(exp).toFixed(1).replace('.', '')}.cube`;
      lutText = Core.cubeText(lut, 33, lutName.replace('.cube', ''), 'CopyCat input transform -> Rec.709');
    }
    progress(8, 'Aluth colour version ekak hadala frame eka export karanawa…');
    const prep = await api.prepare({ space, lutText, lutName }); checkCancel();
    const nBmp = await bmpOf(prep.frame);
    const N = pixelsOf(nBmp, 480); const W = N.w, H = N.h;
    progress(22, 'Reference eka analyse karanawa…');
    const refPx = concat(st.refs.map(r => pixelsOf(r.bmp, 360).px));
    const P = { strength: +$('strength').value / 100, luma: 1, color: 1, sat: 1, skin: $('skin').checked ? 0.75 : 0 };
    const model = Core.buildStyle(N.px, refPx);
    const ideal = Engine.makeIdeal(model, N.px, P);
    const opts = { hueBands: $('hue').checked };
    let recipe = Engine.initialRecipe(N.px, ideal, opts);
    const passes = +$('passes').value;
    if ($('live').checked) {
      // grow the tree node by node in Resolve's node editor (INPUT is already there)
      const full = Engine.nodes(recipe, opts);
      for (let k = 2; k < full.length; k++) {
        checkCancel();
        progress(24 + 6 * k / full.length, `Node ${k} / ${full.length}: ${full[k - 1].label}`);
        await api.applyQuiet(full.slice(0, k));
        await new Promise(r => setTimeout(r, 320));
      }
    }
    let best = null, lastFrame = null;
    for (let it = 0; it <= passes; it++) {
      checkCancel();
      progress(30 + 65 * it / (passes + 1), it ? `Refine pass ${it} / ${passes} — values update wenawa…` : 'Full node tree eka apply karanawa…');
      const res = await api.apply(Engine.nodes(recipe, opts));
      const bmp = await bmpOf(res.frame);
      const R = pixelsOf(bmp, 0, W, H).px;
      const err = Engine.error(R, ideal);
      if (!best || err < best.err) best = { err, recipe: JSON.parse(JSON.stringify(recipe)), bmp };
      lastFrame = { recipe, err };
      if (it < passes) recipe = Engine.refine(recipe, N.px, ideal, R, opts);
    }
    if (lastFrame.recipe !== best.recipe && best.err < lastFrame.err - 0.05) { progress(97, 'Hondama result eka apply karanawa…'); await api.apply(Engine.nodes(best.recipe, opts)); }
    progress(100, 'Iwarai');
    st.graded = true; $('restore').disabled = false;
    showResult(best, N.px, ideal);
    status(`Grade eka hadala iwarai. Match error ${best.err.toFixed(1)} / 255. Nodes edit karanna puluwan.`);
  } catch (e) {
    if (e.message === '__cancel__') {
      try { await api.restore(); } catch (_) {}
      st.graded = false; $('restore').disabled = true; status('Cancel una. Original grade eka restore kala.');
    } else status(e.message, true);
  } finally {
    st.busy = false; $('overlay').hidden = true; $('create').disabled = !st.refs.length;
  }
});

function showResult(best, neutral, ideal) {
  $('result').hidden = false; $('imgRef').src = st.refs[0].url;
  const c = document.createElement('canvas'); c.width = best.bmp.width; c.height = best.bmp.height; c.getContext('2d').drawImage(best.bmp, 0, 0);
  $('imgOut').src = c.toDataURL('image/jpeg', 0.85);
  const r = best.recipe;
  const bands = (r.hueSat || []).map(b => `${b.key} ${b.g < 1 ? '−' : '+'}${Math.abs(Math.round((b.g - 1) * 100))}%`).join(', ');
  $('summary').textContent = `Nodes: INPUT → EXPOSURE → BALANCE → CONTRAST (Y curve) → COLOR (RGB curves) → SAT (${Math.round(r.sat * 50)} + Lum vs Sat)${bands ? ' → HUE (' + bands + ')' : ''} → SKIN → LOOK. EXPOSURE, BALANCE, SKIN, LOOK nodes oyata hadanna his thiyala thiyenne.`;
}

$('restore').addEventListener('click', async () => {
  try { const r = await api.restore(); st.graded = false; $('restore').disabled = true; $('result').hidden = true; status(r.restored ? `Original grade (${r.version}) eka restore kala. "${r.ccVersion}" version eka Local Versions wala thiyenawa.` : 'Restore karanna dewal na.'); }
  catch (e) { status(e.message, true); }
});

$('showLog').addEventListener('click', async () => { const b = $('logBox'); b.hidden = !b.hidden; if (!b.hidden) { try { b.textContent = await api.log() || '(empty)'; } catch (e) { b.textContent = e.message; } } });

async function poll() {
  try { const s = await api.status(); $('conn').textContent = `Resolve: ${s.project} · ${s.clip}`; }
  catch (e) { $('conn').textContent = 'Resolve: ' + e.message; }
}
async function checkUpdate() {
  try {
    const u = await api.checkUpdate();
    if (!u.available) return;
    $('updText').textContent = `CopyCat ${u.latest} thiyenawa (oya thiyenne ${u.current}).`;
    $('update').hidden = false;
  } catch (e) { /* offline: ignore */ }
}
$('updBtn').addEventListener('click', async () => {
  const b = $('updBtn'); b.disabled = true; $('updText').textContent = 'Download karanawa…';
  try { const r = await api.installUpdate(); $('updText').textContent = `Installer eka open una (v${r.version}). Install karala Resolve restart karanna.`; }
  catch (e) { $('updText').textContent = 'Update eka fail una: ' + e.message; b.disabled = false; }
});
setTimeout(checkUpdate, 2500);

poll(); setInterval(() => { if (!st.busy) poll(); }, 4000);
}
