'use strict';

const {existsSync} = require('node:fs');
const path = require('node:path');
const youtubeJobsRoute = '/api/v1/music/youtube-jobs';
const maximumEntries = 60;
const maximumBodyBytes = 48 * 1024;
const videoId = /^[A-Za-z0-9_-]{11}$/;
const pending = new Set(['queued', 'running', 'converting', 'paused']);
const retryable = new Set(['failed', 'paused', 'cancelled']);
const formats = {
 audio: new Set(['mp3', 'm4a', 'flac', 'wav', 'original']),
 video: new Set(['mp4', 'mkv', 'original']),
};
const qualities = {
 audio: new Set(['128', '192', '256', '320']),
 video: new Set(['best', '360', '480', '720', '1080', '1440', '2160']),
};

function requestError(status, message) {
 return Object.assign(new Error(message), {status});
}

async function readRequest(req) {
 if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
  throw requestError(415, 'Send a JSON download request.');
 }
 const parts = [];
 let size = 0;
 for await (const part of req.iterator({destroyOnReturn: false})) {
  size += part.length;
  if (size > maximumBodyBytes) throw requestError(413, 'The download request is too large.');
  parts.push(part);
 }
 let payload;
 try { payload = JSON.parse(Buffer.concat(parts).toString('utf8')); }
 catch { throw requestError(400, 'Invalid YouTube download request.'); }
 if (payload && Object.hasOwn(payload, 'action')) {
  const {action, id} = payload;
  if (action !== 'retry' || typeof id !== 'string' || id.length !== 17 ||
      !/^(audio|video)-[A-Za-z0-9_-]{11}$/.test(id) || Object.keys(payload).length !== 2) {
   throw requestError(400, 'Choose an existing YouTube download to retry.');
  }
  return {action,id};
 }
 const {entries,kind,format,quality} = payload || {};
 const qualityValue = typeof quality === 'string' || Number.isSafeInteger(quality) ? String(quality) : '';
 if (typeof kind !== 'string' || !Object.hasOwn(formats, kind) || !formats[kind].has(format) || !qualities[kind].has(qualityValue)) {
  throw requestError(400, 'Choose a supported download format and quality.');
 }
 if (Object.keys(payload).some(key => !['entries','kind','format','quality'].includes(key)) ||
     !Array.isArray(entries) || entries.length < 1 || entries.length > maximumEntries) {
  throw requestError(400, 'Choose up to 60 YouTube videos.');
 }
 const verified = new Map();
 for (const entry of entries) {
  if (typeof entry?.id !== 'string' || entry.id.length !== 11 || !videoId.test(entry.id) ||
      typeof entry.title !== 'string' || entry.title.length > 240 ||
      Object.keys(entry).some(key => key !== 'id' && key !== 'title')) {
   throw requestError(400, 'Use valid YouTube video IDs and titles.');
  }
  const title = entry.title.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() || 'YouTube media';
  if (!verified.has(entry.id)) verified.set(entry.id, {id: entry.id, title});
 }
 return {entries: [...verified.values()], kind, format, quality: qualityValue};
}

function musicSyncYoutube({database, createWorker, audioFolder, videoFolder}) {
 database.exec(`
  CREATE TABLE IF NOT EXISTS music_youtube_grants(
   device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS music_youtube_jobs(
   device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
   job_id TEXT NOT NULL,
   label TEXT NOT NULL,
   requested INTEGER NOT NULL,
   PRIMARY KEY(device_id, job_id)
  );
 `);
 const paired = database.prepare('SELECT id FROM devices WHERE id=?');
 const grant = database.prepare('SELECT 1 FROM music_youtube_grants WHERE device_id=?');
 const allow = database.prepare('INSERT OR IGNORE INTO music_youtube_grants(device_id) VALUES(?)');
 const deny = database.prepare('DELETE FROM music_youtube_grants WHERE device_id=?');
 const owned = database.prepare(`
  SELECT DISTINCT job_id FROM music_youtube_jobs JOIN music_youtube_grants USING(device_id)
 `);
 const history = database.prepare(`
  SELECT job_id,label FROM music_youtube_jobs WHERE device_id=? ORDER BY requested DESC, rowid DESC LIMIT 60
 `);
 const remember = database.prepare(`
  INSERT INTO music_youtube_jobs(device_id,job_id,label,requested) VALUES(?,?,?,?)
  ON CONFLICT(device_id,job_id) DO UPDATE SET requested=excluded.requested
 `);
 const claim = database.prepare('SELECT job_id,label FROM music_youtube_jobs WHERE device_id=? AND job_id=?');
 const destinations = {audio: 'Audio · ' + path.basename(audioFolder), video: 'Video · ' + path.basename(videoFolder)};
 let worker;
 const allowed = deviceId => Boolean(grant.get(deviceId));
 const downloader = () => worker ??= createWorker();
 const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;

 function summarize(rows) {
  if (!rows.length) return {items: [], destinations};
  const byId = new Map(downloader().jobs.map(job => [job.id,job]));
  return {items: rows.flatMap(({job_id,label}) => {
   const job = byId.get(job_id);
   return job ? [{
    id: job.id, title: label, state: job.state, done: count(job.done), total: count(job.total),
    ...(job.state === 'failed' ? {problem: 'The computer could not finish this download.'} : {}),
   }] : [];
  }), destinations};
 }

 function cancelUnowned() {
  if (!worker) return;
  const approved = new Set(owned.all().map(row => row.job_id));
  const stale = worker.jobs.filter(job => pending.has(job.state) && !approved.has(job.id));
  const enabled = worker.config.enabled;
  worker.config.enabled = false;
  try {
   stale.forEach(job => worker.control(job.id, 'cancelled'));
  } finally {
   worker.config.enabled = enabled;
  }
 }

 function setGrant(deviceId, enabled) {
  if (typeof deviceId !== 'string' || typeof enabled !== 'boolean' || !paired.get(deviceId)) {
   throw new Error('Choose a current paired device.');
  }
  if (enabled) allow.run(deviceId);
  else {
   deny.run(deviceId);
   cancelUnowned();
   worker?.pump();
  }
 }

 function resume() {
  if (!owned.get()) return;
  downloader();
  cancelUnowned();
  worker.pump();
 }

 function enqueue(deviceId, {entries, kind, format, quality}) {
  const jobs = downloader();
  if (!jobs.config.enabled) throw requestError(503, 'YouTube downloads are unavailable on this computer.');
  const ids = entries.map(entry => kind + '-' + entry.id);
  const counts = new Set(jobs.jobs.filter(job => pending.has(job.state)).map(job => job.id));
  const existing = new Map(jobs.jobs.map(job => [job.id,job]));
  for (const id of ids) {
   const job = existing.get(id);
   if (!job || (job.state === 'complete' && !existsSync(path.join(job.folder, job.name)))) counts.add(id);
  }
  if (counts.size > maximumEntries) throw requestError(429, 'The computer download queue is full.');

  database.exec('BEGIN IMMEDIATE');
  try {
   const now = Date.now();
   entries.forEach((entry,index) => remember.run(deviceId, ids[index], entry.title, now));
   database.exec('COMMIT');
  } catch (error) {
   database.exec('ROLLBACK');
   throw error;
  }
  // Persist the granted ownership before the existing worker can start a transfer.
  jobs.enqueue(entries, kind, {format,quality});
  return summarize(history.all(deviceId));
 }

 function retry(deviceId, id) {
  const row = claim.get(deviceId, id);
  if (!row) throw requestError(404, 'This YouTube download is unavailable to this device.');
  const jobs = downloader();
  const job = jobs.jobs.find(candidate => candidate.id === id);
  if (!job || !retryable.has(job.state) || jobs.active.has(id)) {
   throw requestError(409, 'This YouTube download cannot be retried right now.');
  }
  if (!jobs.config.enabled) throw requestError(503, 'YouTube downloads are unavailable on this computer.');
  if (!pending.has(job.state) && jobs.jobs.filter(candidate => pending.has(candidate.state)).length >= maximumEntries) {
   throw requestError(429, 'The computer download queue is full.');
  }
  remember.run(deviceId, id, row.label, Date.now());
  jobs.control(id, 'queued');
  return summarize(history.all(deviceId));
 }

 async function route(req, res, {json, authorization}, deviceId, token) {
  if (!req.socket.encrypted) return json(426, {message: 'Encrypted connection required.'});
  if (!allowed(deviceId)) return json(403, {message: 'Allow YouTube downloads for this device in Music Sync on the computer.'});
  if (req.method === 'GET') return json(200, summarize(history.all(deviceId)));
  if (req.method !== 'POST') return json(405, {message: 'Use GET or POST for YouTube downloads.'});
  try {
   const request = await readRequest(req);
   if (res.destroyed) return;
   if (authorization.authenticate(token)?.id !== deviceId) return json(401, {message: 'Pair this device again.'});
   if (!allowed(deviceId)) return json(403, {message: 'Allow YouTube downloads in Music Sync on the computer.'});
   return json(200, request.action === 'retry' ? retry(deviceId, request.id) : enqueue(deviceId, request));
  } catch (error) {
   req.resume();
   if (!res.destroyed) return json(error.status || 503, {
    message: error.status ? error.message : 'The computer could not queue this YouTube download.',
   });
  }
 }

 return {allowed, route, setGrant, resume, shutdown: () => worker?.shutdown()};
}

module.exports = {musicSyncYoutube, youtubeJobsRoute};
