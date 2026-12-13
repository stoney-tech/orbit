const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('mini', {
  command: (action, value) => ipcRenderer.send('mini-command', action, value),
  onState: fn => {
    const listener = (_event, state) => fn(state);
    ipcRenderer.on('mini-state', listener);
    return () => ipcRenderer.removeListener('mini-state', listener);
  }
});
