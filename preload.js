const { ipcRenderer, contextBridge } = require('electron');

/* ---- local data file <-> localStorage ---- */
let mt = {};          // last-changed time per key (used to merge with the cloud)
let prev = {};        // snapshot of the last values we saw

try {
  const saved = ipcRenderer.sendSync('bp-load') || {};
  mt = saved._mt || {};
  const keys = Object.keys(saved).filter(k => k !== '_mt');
  if (keys.length) {
    localStorage.clear();
    keys.forEach(k => { localStorage.setItem(k, saved[k]); prev[k] = saved[k]; });
  }
} catch (e) { console.error(e); }

function flush() {
  try {
    const o = {}, now = Date.now();
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('bp_')) o[k] = localStorage.getItem(k);
    }
    let changed = false;
    for (const k of Object.keys(o)) if (prev[k] !== o[k]) { mt[k] = now; changed = true; }
    for (const k of Object.keys(prev)) if (!(k in o)) { delete mt[k]; changed = true; }
    if (!changed) return;
    prev = o;
    ipcRenderer.send('bp-save', { ...o, _mt: mt });
  } catch (e) { console.error(e); }
}
setInterval(flush, 1500);
window.addEventListener('beforeunload', flush);

window.addEventListener('DOMContentLoaded', () => {
  const x = document.getElementById('bX');
  if (x) x.addEventListener('click', () => { flush(); ipcRenderer.send('bp-close'); }, true);
});

/* ---- account API for the page ---- */
contextBridge.exposeInMainWorld('bpAuth', {
  status: () => ipcRenderer.invoke('auth-status'),
  signIn: (e, p) => ipcRenderer.invoke('auth-signin', e, p),
  signUp: (e, p) => ipcRenderer.invoke('auth-signup', e, p),
  google: () => ipcRenderer.invoke('auth-google'),
  signOut: () => ipcRenderer.invoke('auth-signout'),
  sync: () => { flush(); return ipcRenderer.invoke('auth-sync'); }
});

contextBridge.exposeInMainWorld('bpWin', { minimize: () => ipcRenderer.send('bp-min') });
