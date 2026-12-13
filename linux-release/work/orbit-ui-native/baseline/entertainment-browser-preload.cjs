const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('browserToolbar',{
 command:(action,value)=>ipcRenderer.invoke('orbit-browser-command',action,value),
 state:callback=>ipcRenderer.on('orbit-browser-state',(_event,state)=>callback(state)),
 focusAddress:callback=>ipcRenderer.on('orbit-browser-address',()=>callback())
});
