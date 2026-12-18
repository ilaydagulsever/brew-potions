const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');

/* ------------------------------------------------------------------ */
/*  Local data file                                                    */
/* ------------------------------------------------------------------ */
const dataFile = () => path.join(app.getPath('userData'), 'brew-potions-data.json');
const authFile = () => path.join(app.getPath('userData'), 'session.bin');

function readData() {
  try { return JSON.parse(fs.readFileSync(dataFile(), 'utf8')); } catch { return {}; }
}
function writeData(obj) {
  const f = dataFile(), tmp = f + '.tmp';
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(obj));
    if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak');
    fs.renameSync(tmp, f);
  } catch (e) { console.error('save failed', e); }
}

/* ------------------------------------------------------------------ */
/*  Supabase config + session                                          */
/* ------------------------------------------------------------------ */
function readConfig() {
  const candidates = [
    path.join(app.getPath('userData'), 'supabase.config.json'),
    path.join(__dirname, 'supabase.config.json')
  ];
  for (const f of candidates) {
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (c.url && c.anonKey && !/YOUR-/.test(c.url + c.anonKey)) return { url: c.url.replace(/\/$/, ''), key: c.anonKey };
    } catch {}
  }
  return null;
}
let CFG = null;
let session = null;

function loadSession() {
  try {
    const raw = fs.readFileSync(authFile());
    const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8');
    session = JSON.parse(txt);
  } catch { session = null; }
}
function saveSession(s) {
  session = s;
  try {
    if (!s) { fs.rmSync(authFile(), { force: true }); return; }
    const txt = JSON.stringify(s);
    fs.mkdirSync(path.dirname(authFile()), { recursive: true });
    fs.writeFileSync(authFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt));
  } catch (e) { console.error('session save failed', e); }
}

async function api(pathname, { method = 'GET', body, token, headers = {} } = {}) {
  const r = await fetch(CFG.url + pathname, {
    method,
    headers: { apikey: CFG.key, 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || CFG.key), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const txt = await r.text();
  let j = null; try { j = txt ? JSON.parse(txt) : null; } catch {}
  if (!r.ok) throw new Error((j && (j.msg || j.error_description || j.message || j.error)) || ('HTTP ' + r.status));
  return j;
}

function toSession(j) {
  return {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000,
    userId: j.user && j.user.id,
    email: j.user && j.user.email
  };
}

async function validToken() {
  if (!CFG || !session) return null;
  if (session.expires_at - Date.now() > 60000) return session.access_token;
  try {
    const j = await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } });
    saveSession(toSession(j));
    return session.access_token;
  } catch (e) {
    if (/network|fetch failed|ENOTFOUND|ECONN/i.test(String(e.message))) return null; // offline: keep session
    saveSession(null);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Sync (merge local file with the user's row in the cloud)           */
/* ------------------------------------------------------------------ */
const LOCAL_ONLY = new Set(['bp_act', 'bp_acct', '_mt']);

function parse(v) { try { return JSON.parse(v); } catch { return null; } }

function merge(local, remote) {
  const lm = local._mt || {}, rm = remote._mt || {};
  const out = {}, mt = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const k of keys) {
    if (LOCAL_ONLY.has(k)) { if (k in local) out[k] = local[k]; continue; }
    if (!(k in remote)) { out[k] = local[k]; mt[k] = lm[k] || 0; continue; }
    if (!(k in local)) { out[k] = remote[k]; mt[k] = rm[k] || 0; continue; }
    if (k === 'bp_log') {
      const a = parse(local[k]) || [], b = parse(remote[k]) || [];
      const byId = new Map();
      [...b, ...a].forEach(e => { if (e && e.id != null) byId.set(e.id, e); });
      out[k] = JSON.stringify([...byId.values()].sort((x, y) => x.ts - y.ts));
      mt[k] = Math.max(lm[k] || 0, rm[k] || 0);
    } else if ((rm[k] || 0) > (lm[k] || 0)) { out[k] = remote[k]; mt[k] = rm[k]; }
    else { out[k] = local[k]; mt[k] = lm[k] || 0; }
  }
  out._mt = mt;
  return out;
}

const syncable = o => JSON.stringify(Object.keys(o).filter(k => !LOCAL_ONLY.has(k)).sort().map(k => [k, o[k]]));

let syncing = false, suspend = false, timer = null, win = null;

async function syncNow() {
  if (syncing || !CFG || !session) return { ok: false, changed: false };
  syncing = true;
  try {
    const token = await validToken();
    if (!token) return { ok: false, changed: false };
    const rows = await api('/rest/v1/user_data?select=data&user_id=eq.' + session.userId, { token });
    const remote = (rows && rows[0] && rows[0].data) || {};
    const local = readData();
    const merged = merge(local, remote);
    const changedLocal = syncable(merged) !== syncable(local);
    if (changedLocal) writeData({ ...local, ...merged });
    const toCloud = { ...merged }; delete toCloud.bp_act; delete toCloud.bp_acct;
    if (syncable(toCloud) !== syncable(remote)) {
      await api('/rest/v1/user_data?on_conflict=user_id', {
        method: 'POST', token, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: { user_id: session.userId, data: toCloud, updated_at: new Date().toISOString() }
      });
    }
    return { ok: true, changed: changedLocal };
  } catch (e) {
    console.error('sync failed', e.message);
    return { ok: false, changed: false, error: e.message };
  } finally { syncing = false; }
}

function reloadWindow() {
  if (!win || win.isDestroyed()) return;
  suspend = true;
  win.webContents.reload();
}

async function syncAndMaybeReload() {
  const r = await syncNow();
  if (r.changed) reloadWindow();
  return r;
}

function scheduleSync() {
  if (!session) return;
  clearTimeout(timer);
  timer = setTimeout(syncAndMaybeReload, 4000);
}

/* ------------------------------------------------------------------ */
/*  Google sign-in through the system browser                          */
/* ------------------------------------------------------------------ */
const PORT = 53682;
function googleFlow() {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, val) => { if (done) return; done = true; clearTimeout(to); srv.close(); err ? reject(err) : resolve(val); };
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
      if (u.pathname === '/cb') {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end('<body style="font-family:sans-serif;text-align:center;padding:40px;background:#fde4ec;color:#5a3a4a">Signing you in...<script>fetch("/tok?"+location.hash.slice(1)).then(function(){document.body.textContent="Done. You can close this tab and go back to Brew Potions."})</script></body>');
      } else if (u.pathname === '/tok') {
        res.end('ok');
        const p = u.searchParams;
        if (p.get('access_token')) finish(null, { access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_in: p.get('expires_in') });
        else finish(new Error(p.get('error_description') || 'Google sign-in was cancelled'));
      } else { res.statusCode = 404; res.end(); }
    });
    srv.on('error', e => finish(e));
    const to = setTimeout(() => finish(new Error('Sign-in timed out')), 180000);
    srv.listen(PORT, '127.0.0.1', () => {
      shell.openExternal(CFG.url + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent('http://127.0.0.1:' + PORT + '/cb'));
    });
  });
}

/* ------------------------------------------------------------------ */
/*  IPC                                                                */
/* ------------------------------------------------------------------ */
ipcMain.on('bp-load', e => { e.returnValue = readData(); });
ipcMain.on('bp-save', (_e, obj) => {
  if (suspend || !obj || typeof obj !== 'object') return;
  writeData(obj);
  scheduleSync();
});
ipcMain.on('bp-close', () => app.quit());
ipcMain.on('bp-min', () => { if (win && !win.isDestroyed()) win.minimize(); });

const fail = e => ({ ok: false, error: String(e.message || e) });

ipcMain.handle('auth-status', () => ({ configured: !!CFG, email: session ? session.email : null }));

ipcMain.handle('auth-signin', async (_e, email, password) => {
  if (!CFG) return fail('Cloud is not configured');
  try {
    saveSession(toSession(await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })));
    const r = await syncNow();
    if (r.changed) reloadWindow();
    return { ok: true };
  } catch (e) { return fail(e); }
});

ipcMain.handle('auth-signup', async (_e, email, password) => {
  if (!CFG) return fail('Cloud is not configured');
  try {
    const j = await api('/auth/v1/signup', { method: 'POST', body: { email, password } });
    if (!j || !j.access_token) return { ok: true, confirm: true };
    saveSession(toSession(j));
    const r = await syncNow();
    if (r.changed) reloadWindow();
    return { ok: true };
  } catch (e) { return fail(e); }
});

ipcMain.handle('auth-google', async () => {
  if (!CFG) return fail('Cloud is not configured');
  try {
    const t = await googleFlow();
    const user = await api('/auth/v1/user', { token: t.access_token });
    saveSession(toSession({ ...t, user }));
    const r = await syncNow();
    if (r.changed) reloadWindow();
    if (win && !win.isDestroyed()) win.focus();
    return { ok: true };
  } catch (e) { return fail(e); }
});

ipcMain.handle('auth-signout', async () => {
  try { if (session) await api('/auth/v1/logout', { method: 'POST', token: session.access_token }); } catch {}
  saveSession(null);
  return { ok: true };
});

ipcMain.handle('auth-sync', async () => (session ? await syncAndMaybeReload() : { ok: false }));

/* ------------------------------------------------------------------ */
/*  Window                                                             */
/* ------------------------------------------------------------------ */
function create() {
  win = new BrowserWindow({
    width: 382, height: 694,
    useContentSize: true,
    frame: false, transparent: true, hasShadow: false,
    resizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: false, contextIsolation: true }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.webContents.on('did-finish-load', () => {
    suspend = false;
    win.webContents.insertCSS(`
      html,body{background:transparent!important;overflow:hidden!important}
      .win{position:fixed!important;left:0!important;top:0!important;box-shadow:none!important}
      .bar{-webkit-app-region:drag;cursor:default}
      .bar button,.bar .ib{-webkit-app-region:no-drag}
      #pad{display:none}
    `);
  });
}

const single = app.requestSingleInstanceLock();
if (!single) app.quit();
else {
  app.whenReady().then(async () => {
    CFG = readConfig();
    loadSession();
    // pull the latest cloud data before the window opens (max 4 s, works offline)
    if (CFG && session) await Promise.race([syncNow(), new Promise(r => setTimeout(r, 4000))]);
    create();
    setInterval(() => { if (session) syncAndMaybeReload(); }, 5 * 60 * 1000);
  });
  app.on('window-all-closed', () => app.quit());
}
