const path = require('node:path');
const fs = require('node:fs');
const {app, screen} = require('electron');

module.exports = ({BrowserWindow, ipcMain, win, library}) => {
  const settingsFile = path.join(app.getPath('userData'), 'mini-window.json');
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch {}
  let mini = null;
  let last = null;
  let artworkKey = '';
  let artworkCache = new Map();
  const queueHeight = 208;
  const trusted = event => !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame;
  const number = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

  function persist() {
    if (!mini || mini.isDestroyed()) return;
    const {x, y, width, height} = mini.getBounds();
    saved = {...saved, version: 2, x, y, width, height,
      compactHeight: saved.expanded ? saved.compactHeight : height};
    try {
      fs.writeFileSync(settingsFile + '.tmp', JSON.stringify(saved), {mode: 0o600});
      fs.renameSync(settingsFile + '.tmp', settingsFile);
    } catch (error) {
      console.error('Could not save mini player placement:', error.message);
    }
  }

  function roundedShape() {
    if (!mini || mini.isDestroyed() || process.platform !== 'linux' || !mini.setShape) return;
    const {width, height} = mini.getBounds();
    const radius = 22;
    const rects = [{x: 0, y: radius, width, height: Math.max(1, height - radius * 2)}];
    for (let y = 0; y < radius; y++) {
      const inset = Math.ceil(radius - Math.sqrt(radius ** 2 - (radius - y - .5) ** 2));
      rects.push({x: inset, y, width: width - inset * 2, height: 1});
      rects.push({x: inset, y: height - y - 1, width: width - inset * 2, height: 1});
    }
    try { mini.setShape(rects); } catch {}
  }

  function publish() {
    if (mini && !mini.isDestroyed() && !mini.webContents.isLoadingMainFrame()) {
      mini.webContents.send('mini-state', {...last, top: saved.top === true,
        expanded: saved.expanded === true, lock: saved.lock === true, opacity: saved.opacity || 1});
    }
  }

  function artwork(id) {
    if (artworkCache.has(id)) return artworkCache.get(id);
    let url = '';
    try {
      const item = library.describe(id);
      const candidate = item?.artwork || item?.thumbnail;
      if (typeof candidate === 'string' && /^(file:|https?:|data:image\/|orbit-local:)/i.test(candidate)) url = candidate;
    } catch {}
    artworkCache.set(id, url);
    return url;
  }

  function expand(value) {
    const expanded = value === true;
    if (expanded === !!saved.expanded) return;
    const bounds = mini.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const compactHeight = expanded ? bounds.height : saved.compactHeight || 310;
    saved.compactHeight = compactHeight;
    saved.expanded = expanded;
    const height = Math.min(area.height, Math.max(284, compactHeight + (expanded ? queueHeight : 0)));
    mini.setBounds({x: bounds.x, y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
      width: bounds.width, height});
    persist();
    publish();
  }

  ipcMain.handle('personal-mini-open', event => {
    if (!trusted(event)) throw Error('Untrusted sender');
    if (mini && !mini.isDestroyed()) { mini.show(); mini.focus(); return true; }
    const area = screen.getDisplayMatching(win.getBounds()).workArea;
    const width = Math.min(area.width, Math.max(440, Math.min(900, number(saved.width, 560))));
    const compactHeight = saved.version === 2 ? number(saved.compactHeight, 310) : 310;
    const height = Math.min(area.height, Math.max(284, compactHeight + (saved.expanded ? queueHeight : 0)));
    const visible = Number.isFinite(saved.x) && Number.isFinite(saved.y) &&
      screen.getAllDisplays().some(({workArea}) => saved.x >= workArea.x &&
        saved.y >= workArea.y && saved.x < workArea.x + workArea.width - 80 &&
        saved.y < workArea.y + workArea.height - 80);
    saved.compactHeight = compactHeight;
    mini = new BrowserWindow({
      width, height, minWidth: 440, minHeight: 284, maxWidth: 900,
      ...(visible ? {x: saved.x, y: saved.y} : {}),
      title: 'Orbit · Mini player', frame: false, transparent: true,
      backgroundColor: '#00000000', roundedCorners: true, hasShadow: true,
      alwaysOnTop: saved.top === true, autoHideMenuBar: true, show: false,
      webPreferences: {preload: path.join(__dirname, 'mini-preload.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true}
    });
    mini.setOpacity(Math.max(.4, Math.min(1, number(saved.opacity, 1))));
    mini.setMovable(saved.lock !== true);
    mini.setResizable(saved.lock !== true);
    mini.on('move', persist);
    mini.on('resize', () => { roundedShape(); persist(); });
    mini.on('close', persist);
    mini.on('closed', () => { mini = null; });
    mini.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    mini.webContents.on('will-navigate', event => event.preventDefault());
    mini.webContents.once('did-finish-load', publish);
    mini.once('ready-to-show', () => { roundedShape(); mini.show(); });
    mini.loadFile(path.join(__dirname, 'mini.html'));
    return true;
  });

  ipcMain.on('personal-mini-state', (event, state) => {
    if (!trusted(event) || !state || typeof state.title !== 'string') return;
    const entries = Array.isArray(state.queue) ? state.queue.slice(0, 100) : [];
    const key = String(state.id) + entries.map(row => row?.id).join('|');
    if (key !== artworkKey) { artworkKey = key; artworkCache = new Map(); }
    const currentId = typeof state.id === 'string' ? state.id.slice(0, 200) : '';
    last = {
      id: currentId, title: state.title.slice(0, 500), artist: String(state.artist || '').slice(0, 500),
      album: String(state.album || '').slice(0, 500), year: String(state.year || '').slice(0, 12),
      artwork: artwork(currentId), position: Math.max(0, number(state.position)),
      duration: Math.max(0, number(state.duration)), paused: !!state.paused,
      volume: Math.max(0, Math.min(1, number(state.volume, 1))),
      favorite: state.favorite === true, shuffle: state.shuffle === true,
      repeat: [0, 1, 2].includes(state.repeat) ? state.repeat : 0,
      queue: entries.filter(row => row && typeof row.id === 'string').map(row => ({
        id: row.id.slice(0, 200), title: String(row.title || '').slice(0, 500),
        artist: String(row.artist || '').slice(0, 500),
        duration: Math.max(0, number(row.duration)), artwork: artwork(row.id)
      }))
    };
    publish();
  });

  ipcMain.on('mini-command', (event, action, value) => {
    if (!mini || mini.isDestroyed() || event.sender !== mini.webContents ||
        event.senderFrame !== mini.webContents.mainFrame) return;
    if (action === 'close') { mini.close(); return; }
    if (action === 'restore') { win.show(); win.focus(); mini.close(); return; }
    if (action === 'queue') { expand(value); return; }
    if (action === 'top') { mini.setAlwaysOnTop(value === true); saved.top = value === true; persist(); publish(); return; }
    if (action === 'lock') { mini.setMovable(value !== true); mini.setResizable(value !== true); saved.lock = value === true; persist(); return; }
    if (action === 'opacity' && Number.isFinite(value) && value >= .4 && value <= 1) {
      mini.setOpacity(value); saved.opacity = value; persist(); return;
    }
    const valid = ['play', 'previous', 'next', 'shuffle', 'repeat', 'favorite'].includes(action) ||
      action === 'seek' && Number.isFinite(value) && value >= 0 && value <= last?.duration ||
      action === 'volume' && Number.isFinite(value) && value >= 0 && value <= 1 ||
      action === 'select' && typeof value === 'string' && last?.queue.some(row => row.id === value);
    if (valid && !win.isDestroyed()) win.webContents.send('mini-command', action, value);
  });
  win.on('closed', () => { if (mini && !mini.isDestroyed()) mini.close(); });
};
