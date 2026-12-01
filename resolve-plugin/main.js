// CopyCat for DaVinci Resolve Studio — Workflow Integration plugin (Electron main process)
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const { buildDRX } = require('./grade.js');
const drxParser = require('./vendor/drx-codec/drx-parser.js');
const { patchDRX } = require('./pg-patch.js');

const PLUGIN_ID = 'com.eapasindu.copycat';
const VERSION = require('./package.json').version;
const IS_WIN = process.platform === 'win32';
const PROGRAMDATA = process.env.PROGRAMDATA || 'C:\\ProgramData';
const RESOLVE_SUPPORT = IS_WIN
  ? path.join(PROGRAMDATA, 'Blackmagic Design', 'DaVinci Resolve', 'Support')
  : '/Library/Application Support/Blackmagic Design/DaVinci Resolve';
const LUT_DIR = path.join(RESOLVE_SUPPORT, 'LUT', 'CopyCat');
const TMP = path.join(os.tmpdir(), 'copycat-resolve');

// ---- Resolve connection --------------------------------------------------------------
function loadWI() {
  const candidates = [
    path.join(__dirname, 'WorkflowIntegration.node'),
    path.join(RESOLVE_SUPPORT, 'Developer', 'Workflow Integrations', 'Examples', 'SamplePlugin', 'WorkflowIntegration.node'),
  ];
  for (const p of candidates) { try { if (fs.existsSync(p)) return require(p); } catch (e) { log('WI load failed', p, e.message); } }
  throw new Error('WorkflowIntegration.node hambune na. CopyCat installer eka aye run karanna.');
}
let WI = null, resolve = null;
async function getResolve() {
  if (resolve) return resolve;
  WI = WI || loadWI();
  if (typeof WI.InitializePromise === 'function') {
    if (!(await WI.InitializePromise(PLUGIN_ID))) throw new Error('Resolve ekata connect wenna bari una.');
    resolve = await WI.GetResolvePromise();
  } else {
    if (!WI.Initialize(PLUGIN_ID)) throw new Error('Resolve ekata connect wenna bari una.');
    resolve = WI.GetResolve();
  }
  if (!resolve) throw new Error('Resolve object eka labune na.');
  return resolve;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
let logLines = [];
function log(...a) { const s = new Date().toISOString().slice(11, 19) + ' ' + a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); logLines.push(s); if (logLines.length > 400) logLines.shift(); console.log(s); }

async function ctx() {
  const r = await getResolve();
  const pm = await r.GetProjectManager();
  const project = await pm.GetCurrentProject();
  if (!project) throw new Error('Project ekak open karala na.');
  const timeline = await project.GetCurrentTimeline();
  if (!timeline) throw new Error('Timeline ekak open karala na.');
  const item = await timeline.GetCurrentVideoItem();
  if (!item) throw new Error('Playhead eka clip ekak uda thiyanna (Color page eke).');
  return { r, project, timeline, item };
}

// ---- session state (one grading session at a time) ------------------------------------
let session = null; // { itemName, original:{versionName,versionType}, ccVersion, lutPath, width, height }

async function exportFrame(project, tag) {
  fs.mkdirSync(TMP, { recursive: true });
  const file = path.join(TMP, `${tag}-${Date.now()}.png`);
  let ok = false;
  for (let i = 0; i < 3 && !ok; i++) {
    await wait(i ? 700 : 450); // let the viewer re-render the new grade
    ok = await project.ExportCurrentFrameAsStill(file);
    ok = ok && fs.existsSync(file) && fs.statSync(file).size > 0;
  }
  if (!ok) throw new Error('Current frame eka export karanna bari una (Color page eke playhead eka clip ekak uda da?).');
  const buf = fs.readFileSync(file);
  fs.unlink(file, () => {});
  return buf;
}

const isStale = e => /proxy object|proxyId|invalid object/i.test(String(e && e.message || e));
// Resolve invalidates graph (and sometimes item) proxies after a grade/version change:
// always fetch fresh ones, and retry when a stale proxy slips through.
async function withGraph(fn, tries = 3) {
  for (let a = 0; ; a++) {
    try {
      const c = await ctx();
      const g = await graphOf(c.item);
      return await fn(g, c);
    } catch (e) {
      if (a < tries - 1 && isStale(e)) { log('stale proxy, retrying', e.message); await wait(350); continue; }
      throw e;
    }
  }
}

async function graphOf(item) {
  const g = await item.GetNodeGraph(1);
  if (!g) throw new Error('Node graph eka ganna bari una.');
  return g;
}

async function applyNodes(nodes, label, quiet) {
  const { project } = await ctx();
  const drx = await buildDRX(nodes, { label, width: session.width, height: session.height });
  fs.mkdirSync(TMP, { recursive: true });
  const file = path.join(TMP, `copycat-${Date.now()}.drx`);
  fs.writeFileSync(file, drx);
  const ok = await withGraph(g => g.ApplyGradeFromDRX(file, 0));
  fs.unlink(file, () => {});
  if (!ok) throw new Error('Resolve eka grade (DRX) eka apply kale na.');
  if (session.lutPath) {
    await wait(150);
    const lutOk = await withGraph(g => g.SetLUT(1, session.lutPath));
    if (!lutOk) log('SetLUT returned false', session.lutPath);
  }
  if (quiet) return null;
  return exportFrame(project, 'graded');
}

// ---- IPC ----------------------------------------------------------------------------
function handle(name, fn) {
  ipcMain.handle(name, async (_e, arg) => {
    try { return { ok: true, data: await fn(arg || {}) }; }
    catch (e) { log('ERR', name, e && e.stack || String(e)); return { ok: false, error: e && e.message || String(e) }; }
  });
}

handle('status', async () => {
  const { r, project, timeline, item } = await ctx();
  return {
    project: await project.GetName(), timeline: await timeline.GetName(), clip: await item.GetName(),
    page: await r.GetCurrentPage(), session: !!session, version: VERSION,
  };
});

// Start: new local version (original kept), neutral node tree + input LUT, export neutral frame
handle('prepare', async ({ space, lutText, lutName, pgDrx }) => {
  const { r, project, item } = await ctx();
  if ((await r.GetCurrentPage()) !== 'color') { await r.OpenPage('color'); await wait(600); }
  if (session && session.itemId === (await item.GetUniqueId())) {
    // re-run on the same clip: reuse the CopyCat version
    await item.LoadVersionByName(session.ccVersion, 0);
  } else {
    const original = await item.GetCurrentVersion();
    const names = (await item.GetVersionNameList(0)) || [];
    let n = 1; while (names.includes(`CopyCat ${n}`)) n++;
    const ccVersion = `CopyCat ${n}`;
    if (!(await item.AddVersion(ccVersion, 0))) throw new Error('Aluth colour version ekak hadanna bari una.');
    if (!(await item.LoadVersionByName(ccVersion, 0))) throw new Error('CopyCat version eka load karanna bari una.');
    await wait(200);
    session = {
      itemId: await item.GetUniqueId(), original, ccVersion,
      width: +(await project.GetSetting('timelineResolutionWidth')) || 1920,
      height: +(await project.GetSetting('timelineResolutionHeight')) || 1080,
    };
    log('session', session);
  }
  session.lutPath = null;
  if (pgDrx) {
    // the user's own PowerGrade, applied exactly as Resolve exported it
    await withGraph(g => g.ResetAllGrades());
    fs.mkdirSync(TMP, { recursive: true });
    const file = path.join(TMP, `powergrade-${Date.now()}.drx`);
    fs.writeFileSync(file, pgDrx);
    const ok = await withGraph(g => g.ApplyGradeFromDRX(file, 0));
    fs.unlink(file, () => {});
    if (!ok) throw new Error('Resolve eka oyage PowerGrade (.drx) eka apply kale na.');
    await wait(150);
    const labels = await withGraph(async g => {
      const out = [], n = await g.GetNumNodes();
      for (let i = 1; i <= n; i++) out.push({ index: i, label: (await g.GetNodeLabel(i)) || '' });
      return out;
    });
    session.pgLabels = labels;
    return { frame: await exportFrame(project, 'powergrade'), width: session.width, height: session.height, labels };
  }
  if (space !== 'rec709' && lutText) {
    try {
      fs.mkdirSync(LUT_DIR, { recursive: true });
      const p = path.join(LUT_DIR, lutName.replace(/[^\w.\-]+/g, '_'));
      fs.writeFileSync(p, lutText);
      await project.RefreshLUTList();
      session.lutPath = p;
    } catch (e) {
      throw new Error('Input LUT eka Resolve LUT folder ekata liyanna bari una (' + e.code + '). CopyCat installer eka aye run karanna.');
    }
  }
  await withGraph(g => g.ResetAllGrades());
  const neutral = await applyNodes([{ label: 'INPUT', params: null }], 'CopyCat input');
  return { frame: neutral, width: session.width, height: session.height };
});

handle('apply', async ({ nodes }) => {
  if (!session) throw new Error('Session ekak na.');
  return { frame: await applyNodes(nodes, 'CopyCat') };
});

// live build: grow the node tree one node at a time so it can be watched in the node editor
handle('applyQuiet', async ({ nodes }) => {
  if (!session) throw new Error('Session ekak na.');
  await applyNodes(nodes, 'CopyCat', true);
  return true;
});

// list the nodes of a PowerGrade .drx so the panel can offer a match node
handle('pgNodes', async ({ drxText }) => {
  fs.mkdirSync(TMP, { recursive: true });
  const file = path.join(TMP, `pg-parse-${Date.now()}.drx`);
  fs.writeFileSync(file, drxText);
  try {
    const r = await drxParser.parseDRX(file);
    const indeg = {}; (r.connections || []).forEach(c => { indeg[c.to] = (indeg[c.to] || 0) + 1; });
    return r.nodes.slice().sort((a, b) => a.index - b.index).map(n => {
      const ps = (n.correctors || []).flatMap(c => c.parameters || []).filter(p => typeof p.value === 'number' && /^(lift|gamma|gain|offset|contrast|saturation|highlights|shadows|temperature|tint)\b/.test(p.name || ''));
      const prim = {};
      (n.correctors || []).filter(c => c.type === 1).forEach(c => (c.parameters || []).forEach(p => { if (typeof p.value === 'number' && p.name) prim[p.name] = { id: String(p.id), value: p.value }; }));
      const keyframed = (n.correctors || []).some(c => c.type === 1 && c.keyframed);
      return { id: n.id, index: n.index, label: String(n.label || ''), hasPrimaries: ps.length > 0, prim, keyframed, mixer: (indeg[n.id] || 0) > 1, ofx: (n.ofxTools || []).map(o => String(o.pluginId || '').split('.').pop()) };
    });
  } finally { fs.unlink(file, () => {}); }
});

// apply the user's PowerGrade with some Primary values changed (everything else byte-exact)
handle('applyPatched', async ({ pgDrx, edits }) => {
  if (!session) throw new Error('Session ekak na.');
  const { project } = await ctx();
  const xml = patchDRX(pgDrx, edits);
  fs.mkdirSync(TMP, { recursive: true });
  const file = path.join(TMP, `powergrade-patched-${Date.now()}.drx`);
  fs.writeFileSync(file, xml);
  const ok = await withGraph(g => g.ApplyGradeFromDRX(file, 0));
  fs.unlink(file, () => {});
  if (!ok) throw new Error('Resolve eka wenas karapu PowerGrade eka apply kale na.');
  return { frame: await exportFrame(project, 'patched') };
});

// set an ASC CDL on one node of the current grade, then export the rendered frame
handle('applyCDL', async ({ nodeIndex, label, cdl }) => {
  if (!session) throw new Error('Session ekak na.');
  const { project } = await ctx();
  const idx = await withGraph(async g => {
    if (!label || (await g.GetNodeLabel(nodeIndex)) === label) return nodeIndex;
    const n = await g.GetNumNodes();
    for (let i = 1; i <= n; i++) if ((await g.GetNodeLabel(i)) === label) return i;
    throw new Error(`"${label}" node eka grade eke hambune na.`);
  });
  const f = v => v.map(x => (+x).toFixed(5)).join(' ');
  const ok = await withGraph((g, c) => c.item.SetCDL({ NodeIndex: String(idx), Slope: f(cdl.slope), Offset: f(cdl.offset), Power: f(cdl.power), Saturation: (+cdl.sat).toFixed(5) }));
  if (!ok) throw new Error('SetCDL eka fail una (node ' + idx + ').');
  return { frame: await exportFrame(project, 'cdl'), nodeIndex: idx };
});

handle('restore', async () => {
  if (!session) return { restored: false };
  const { item } = await ctx();
  const o = session.original || {};
  const ok = await item.LoadVersionByName(o.versionName || 'Version 1', o.versionType || 0);
  const s = session; session = null;
  return { restored: !!ok, version: o.versionName, ccVersion: s.ccVersion };
});

handle('finish', async () => { const s = session; session = null; return { ccVersion: s && s.ccVersion }; });
handle('log', async () => logLines.join('\n'));
handle('openUrl', async ({ url }) => { if (/^https:\/\//.test(url)) await shell.openExternal(url); return true; });

// ---- updates (GitHub releases tagged copycat-vX.Y.Z) -------------------------------------
const REPO = 'eapasindu-sudo/lut-generator';
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
function httpGet(url, asStream, hops = 0) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: { 'User-Agent': 'CopyCat-Resolve/' + VERSION, Accept: asStream ? 'application/octet-stream' : 'application/vnd.github+json' } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && hops < 6) { r.resume(); return httpGet(r.headers.location, asStream, hops + 1).then(res, rej); }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode)); }
      if (asStream) return res(r);
      let d = ''; r.setEncoding('utf8'); r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.setTimeout(20000, () => req.destroy(new Error('timeout')));
    req.on('error', rej);
  });
}
let latest = null;
handle('checkUpdate', async () => {
  const rels = await httpGet(`https://api.github.com/repos/${REPO}/releases?per_page=30`);
  const list = (Array.isArray(rels) ? rels : []).filter(r => !r.draft && /^copycat-v\d+\.\d+\.\d+$/.test(r.tag_name))
    .map(r => ({ version: r.tag_name.slice('copycat-v'.length), asset: (r.assets || []).find(a => /\.exe$/i.test(a.name)), page: r.html_url }))
    .filter(r => r.asset).sort((a, b) => cmpVer(b.version, a.version));
  latest = list[0] || null;
  return { current: VERSION, latest: latest && latest.version, available: !!latest && cmpVer(latest.version, VERSION) > 0, page: latest && latest.page };
});
handle('installUpdate', async () => {
  if (!latest) throw new Error('Update check eka mulinma karanna.');
  if (!/^https:\/\/github\.com\/eapasindu-sudo\/lut-generator\/releases\/download\//.test(latest.asset.browser_download_url)) throw new Error('Unexpected download URL');
  fs.mkdirSync(TMP, { recursive: true });
  const file = path.join(TMP, latest.asset.name.replace(/[^\w.\-]+/g, '_'));
  const stream = await httpGet(latest.asset.browser_download_url, true);
  await new Promise((res, rej) => { const out = fs.createWriteStream(file); stream.pipe(out); out.on('finish', res); out.on('error', rej); stream.on('error', rej); });
  if (fs.statSync(file).size !== latest.asset.size) throw new Error('Download eka sampurna na.');
  const err = await shell.openPath(file);
  if (err) throw new Error(err);
  return { file, version: latest.version };
});

// ---- window --------------------------------------------------------------------------
let win;
function createWindow() {
  win = new BrowserWindow({
    width: 440, height: 760, minWidth: 380, minHeight: 560, useContentSize: true,
    title: 'CopyCat', backgroundColor: '#1d1e22', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.on('close', () => app.quit());
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  try { if (WI && WI.CleanUp) WI.CleanUp(); } catch (e) { /* ignore */ }
  app.quit();
});
