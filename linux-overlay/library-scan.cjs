const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const audio = new Set(['.mp3','.m4a','.flac','.wav','.ogg','.opus','.aac','.wma']);
const video = new Set(['.mp4','.mkv','.webm','.mov','.m4v','.avi']);

// The metadata queue alone cannot tell us about files added or removed outside Orbit.
function installScanner(library, app, autoScanEnabled = () => true) {
 const {db} = library;
 const watchers = new Map();
 let pending = true, closed = false, watchFailed = false;
 function invalidate() { pending = true; }
 function closeWatches() {
  for (const watcher of watchers.values()) watcher.close();
  watchers.clear();
 }
 app.once('before-quit', () => { closed = true; closeWatches(); });

 function watch(folder) {
  if (closed || !autoScanEnabled() || watchFailed || watchers.has(folder)) return;
  function failed(error) {
   watchFailed = true;
   console.warn('Library watch unavailable, retrying next scan', error);
   invalidate();
  }
  try {
   const watcher = fs.watch(folder, {persistent:false}, invalidate);
   watcher.on('error', failed);
   watchers.set(folder, watcher);
  } catch (error) { failed(error); }
 }

 // SQLite already stores the scan inputs as typed columns. Compare them directly
 // and keep traversal bookkeeping in memory instead of changing media.scan.
 const upsert = db.prepare(`INSERT INTO media(id,source_id,path,kind,title,size,mtime,added,scan)
  VALUES(?,?,?,?,?,?,?,?,'indexed') ON CONFLICT(path) DO UPDATE SET
  source_id=excluded.source_id,size=excluded.size,mtime=excluded.mtime,missing=0
  WHERE media.source_id IS NOT excluded.source_id OR media.size IS NOT excluded.size
  OR media.mtime IS NOT excluded.mtime OR media.missing IS NOT 0`);
 const refresh = db.prepare(`UPDATE media SET size=:size,mtime=:mtime,missing=0 WHERE id=:id
  AND (size IS NOT :size OR mtime IS NOT :mtime OR missing IS NOT 0)`);
 const missing = db.prepare('UPDATE media SET missing=1 WHERE id=? AND missing IS NOT 1');
 const excluded = db.prepare('SELECT 1 FROM library_exclusions WHERE path=?');
 const tracked = db.prepare(`SELECT m.id,m.path,s.kind FROM media m JOIN sources s ON s.id=m.source_id
  WHERE s.kind='files' OR m.id IN (SELECT media_id FROM explicit_imports)`);
 const candidates = db.prepare(`SELECT id,path FROM media WHERE source_id=? AND missing=0
  AND id NOT IN (SELECT media_id FROM explicit_imports)`);

 // Also notice imports by another database connection, including website imports.
 const version = db.prepare('PRAGMA data_version');
 let scannedVersion;
 library.invalidateScan = invalidate;
 library.pauseScanWatches = () => {
  closeWatches();
  invalidate();
 };
 library.scanPending = () => pending || version.get().data_version !== scannedVersion;
 library.scan = async () => {
  if (library.scanning) throw Error('Scan already running');
  library.scanning = true;
  const report = {indexed:0,warnings:[]};
  // Clear at the start so changes during traversal survive until the next tick.
  pending = !autoScanEnabled();
  try {
   scannedVersion = version.get().data_version;
   closeWatches();
   watchFailed = false;
   for (const row of tracked.all()) {
    watch(path.dirname(row.path));
    let stat;
    try { stat = await fs.promises.stat(row.path); }
    catch (error) {
     if (error.code !== 'ENOENT') {
      console.warn('Library file unavailable', error);
      invalidate();
     }
     missing.run(row.id);
     continue;
    }
    refresh.run({size:stat.size,mtime:stat.mtimeMs,id:row.id});
    if (row.kind === 'files') report.indexed++;
   }
   // Visit nested sources first. The original sorted traversal assigned overlapping
   // files to the last matching source. Avoid rewriting them twice on every scan.
   const seen = new Set();
   for (const source of library.sources().reverse()) {
    if (source.kind === 'files') continue;
    let complete = true;
    async function walk(folder) {
     watch(folder);
     let entries;
     try { entries = await fs.promises.opendir(folder); }
     catch (error) {
      complete = false;
      console.warn('Library directory unavailable', error);
      report.warnings.push('A source directory is unavailable');
      return;
     }
     for await (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(folder,entry.name);
      if (entry.isDirectory()) { await walk(file); continue; }
      const ext = path.extname(file).toLowerCase();
      const kind = audio.has(ext) ? 'music' : video.has(ext) ? 'video' : null;
      if (!entry.isFile() || !kind || (source.kind !== 'mixed' && source.kind !== kind)) continue;
      if (seen.has(file)) { report.indexed++; continue; }
      if (excluded.get(file)) continue;
      try {
       const stat = await fs.promises.stat(file);
       upsert.run(randomUUID(),source.id,file,kind,path.basename(file,ext),stat.size,stat.mtimeMs,Date.now());
       seen.add(file);
       report.indexed++;
      } catch (error) {
       complete = false;
       console.warn('Library file could not be indexed', error);
       report.warnings.push('A media file could not be read');
      }
      if (report.indexed%100 === 0) await new Promise(resolve => setImmediate(resolve));
     }
    }
    await walk(source.path);
    if (!complete) invalidate();
    else for (const row of candidates.all(source.id)) {
     if (!seen.has(row.path)) missing.run(row.id);
    }
   }
   return report;
  } catch (error) {
   invalidate();
   throw error;
  } finally { library.scanning = false; }
 };
}

module.exports = {installScanner};
