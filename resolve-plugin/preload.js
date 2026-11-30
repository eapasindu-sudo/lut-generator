const { contextBridge, ipcRenderer } = require('electron');

const call = (name, arg) => ipcRenderer.invoke(name, arg).then(r => { if (!r.ok) throw new Error(r.error); return r.data; });

contextBridge.exposeInMainWorld('resolveApi', {
  status: () => call('status'),
  prepare: arg => call('prepare', arg),
  apply: nodes => call('apply', { nodes }),
  applyQuiet: nodes => call('applyQuiet', { nodes }),
  restore: () => call('restore'),
  finish: () => call('finish'),
  log: () => call('log'),
  checkUpdate: () => call('checkUpdate'),
  installUpdate: () => call('installUpdate'),
  openUrl: url => call('openUrl', { url }),
});
