const {randomBytes, createHash} = require('node:crypto');
const {readFileSync, writeFileSync, renameSync, unlinkSync} = require('node:fs');
const {join} = require('node:path');

const site = 'https://orbitmedia.app';
const validKey = /^imdb:(movie|tv):tt[0-9]{7,12}$/;

function watchLaterEntry(item) {
  const id = item?.imdbId || item?.id;
  if (typeof id !== 'string' || !/^tt[0-9]{7,12}$/.test(id)) return null;
  if (item.type !== 'movie' && item.type !== 'tv') return null;
  const title = String(item.series || item.title || '').trim().slice(0, 240);
  return title ? {key: 'imdb:' + item.type + ':' + id, title} : null;
}

module.exports = function openAccountSync({folder, safeStorage, openExternal, changed, fetchImpl = fetch}) {
  const file = join(folder, 'account-sync.enc');
  let state;
  let approval;
  let activeSync;
  let error = '';
  let lastSynced = null;
  function requireSecureStorage() {
    if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      throw Error('Unlock your system keyring before connecting your Orbit account.');
    }
  }
  try {
    requireSecureStorage();
    const saved = JSON.parse(safeStorage.decryptString(readFileSync(file)));
    if (/^[a-f0-9]{64}$/.test(saved.token) && Array.isArray(saved.remote) && Array.isArray(saved.queue)) {
      state = saved;
      lastSynced = saved.lastSynced || null;
    }
  } catch (failure) {
    if (failure.code !== 'ENOENT' && safeStorage.isEncryptionAvailable()) error = failure.message;
  }
  function persist(next) {
    requireSecureStorage();
    writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(next)), {mode: 0o600});
    renameSync(file + '.tmp', file);
    state = next;
  }
  async function request(endpoint, token, body) {
    const response = await fetchImpl(site + '/api/account/' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers: {Origin: site, ...(token ? {Authorization: 'Bearer ' + token} : {}),
        ...(body ? {'Content-Type': 'application/json'} : {})},
      redirect: 'error',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw Object.assign(
      Error(result?.error || 'Orbit account request failed (' + response.status + ').'), {status: response.status}
    );
    return result;
  }
  function status() {
    return {connected: !!state, pending: !!approval, code: approval?.code,
      username: state?.username, lastSynced, error, queued: state?.queue.length || 0};
  }
  async function begin() {
    if (state) throw Error('Disconnect the current account first.');
    requireSecureStorage();
    const token = randomBytes(32).toString('hex');
    const challenge = await request('devices', null, {
      action: 'register', tokenHash: createHash('sha256').update(token).digest('hex'), label: 'Orbit Desktop',
    });
    if (!/^[A-Z2-9]{10}$/.test(challenge.code)) throw Error('Invalid approval code.');
    approval = {token, code: challenge.code};
    error = '';
    await openExternal(site + '/account-sync#code=' + challenge.code);
    return status();
  }
  async function finish() {
    const pending = approval;
    if (!pending || state) return status();
    const result = await request('devices', pending.token);
    if (approval !== pending || !result.approved) return status();
    if (typeof result.username !== 'string' || !result.username) throw Error('Missing Orbit account name.');
    persist({token: pending.token, username: result.username, remote: [], queue: []});
    approval = null;
    await sync();
    return status();
  }
  function items() {
    const byKey = new Map((state?.remote || []).map(item => [item.key, item]));
    for (const change of state?.queue || []) {
      if (change.saved) byKey.set(change.key, {key: change.key, title: change.title});
      else byKey.delete(change.key);
    }
    return [...byKey.values()];
  }
  function queueChanges(changes) {
    if (!state) throw Error('Connect an Orbit account first.');
    const byKey = new Map(state.queue.map(change => [change.key, change]));
    for (const change of changes) byKey.set(change.key, {...change, revision: randomBytes(8).toString('hex')});
    persist({...state, queue: [...byKey.values()]});
    void sync();
  }
  function save(item, saved) {
    const entry = watchLaterEntry(item);
    if (!state || !entry) return false;
    queueChanges([{...entry, saved}]);
    return true;
  }
  async function merge(localItems) {
    if (!state) throw Error('Connect an Orbit account first.');
    const alreadySaved = new Set(items().map(item => item.key));
    const additions = localItems.map(watchLaterEntry).filter(item => item && !alreadySaved.has(item.key));
    if (additions.length) queueChanges(additions.map(item => ({...item, saved: true})));
    await sync();
    return status();
  }
  async function runSync(token, changes) {
    try {
      for (const change of changes) {
        if (state?.token !== token) return;
        await request('watch-later', token, {key: change.key, title: change.title, saved: change.saved});
      }
      const result = await request('watch-later', token);
      if (state?.token !== token) return;
      if (!Array.isArray(result.items)) throw Error('Invalid Watch Later response.');
      const remote = result.items.filter(item => item && validKey.test(item.key) && typeof item.title === 'string');
      const sent = new Set(changes.map(change => change.revision));
      const before = JSON.stringify(items());
      const updatedAt = Date.now();
      persist({...state, remote, queue: state.queue.filter(change => !sent.has(change.revision)), lastSynced: updatedAt});
      lastSynced = updatedAt;
      error = '';
      if (JSON.stringify(items()) !== before) changed();
    } catch (failure) {
      if (state?.token === token) error = failure.message;
    }
  }
  function sync() {
    if (!state) return Promise.resolve();
    if (!activeSync) activeSync = runSync(state.token, state.queue).finally(() => {activeSync = null;});
    return activeSync;
  }
  async function disconnect() {
    const current = state;
    if (current) await request('devices', current.token, {action: 'disconnect'});
    try { unlinkSync(file); } catch (failure) { if (failure.code !== 'ENOENT') throw failure; }
    approval = state = undefined;
    lastSynced = null;
    error = '';
    changed();
    return status();
  }
  return {status, begin, finish, items, save, merge, sync, disconnect, watchLaterEntry};
};
