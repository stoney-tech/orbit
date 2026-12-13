const projection = `
 media.id, media.kind, media.title, media.size, media.missing, media.corrections,
 media.favorite, media.added, media.path,
 (SELECT value FROM media_metadata WHERE id=media.id) AS metadata`;

function describeRow({corrections, metadata, path, ...row}, includePath) {
 const overrides = JSON.parse(corrections);
 return {
  ...row,
  ...JSON.parse(metadata || '{}'),
  ...overrides,
  ...(overrides.artwork ? {thumbnail: overrides.artwork} : {}),
  ...(includePath ? {path} : {}),
  favorite: Boolean(row.favorite),
  missing: Boolean(row.missing),
 };
}

function describeMedia(db, id) {
 const row = db.prepare(`SELECT ${projection} FROM media WHERE id=? AND source_id IS NOT NULL`).get(id);
 return row ? describeRow(row, false) : null;
}

function listMedia(db, argumentsForPage = {}, {includePath = false} = {}) {
 const {kind='music', search='', favoriteOnly=false, sort='title', artist='', album='', availableOnly=false} = argumentsForPage;
 if (!['music','video'].includes(kind)) throw Error('Invalid media type');
 const offset = Math.max(0, Math.floor(Number(argumentsForPage.offset) || 0));
 const limit = Math.min(200, Math.max(1, Math.floor(Number(argumentsForPage.limit) || 100)));
 const field = name => `COALESCE(NULLIF(json_extract(corrections,'$.${name}'),''),
  (SELECT json_extract(value,'$.${name}') FROM media_metadata WHERE id=media.id),title) COLLATE NOCASE`;
 const sorts = new Map([
  ['title', field('title')], ['artist', field('artist')], ['album', field('album')],
  ['recent', 'added DESC'],
  ['played', 'COALESCE((SELECT last_played FROM play_history WHERE media_id=media.id),0) DESC'],
 ]);
 const where = ['source_id IS NOT NULL', 'kind=?'];
 const parameters = [kind];
 if (favoriteOnly) where.push('favorite=1');
 if (availableOnly) where.push('missing=0');
 const term = String(search).slice(0, 300);
 if (term) {
  where.push(`(title LIKE ? OR corrections LIKE ? OR EXISTS(
   SELECT 1 FROM media_metadata WHERE id=media.id AND value LIKE ?))`);
  const pattern = '%' + term + '%';
  parameters.push(pattern, pattern, pattern);
 }
 if (artist !== '') {
  where.push(field('artist') + '=?');
  parameters.push(artist);
 }
 if (album !== '') {
  where.push(field('album') + '=?');
  parameters.push(album);
 }
 const filter = where.join(' AND ');
 const order = sorts.get(sort) || sorts.get('title');
 const rows = db.prepare(`SELECT ${projection} FROM media WHERE ${filter} ORDER BY ${order},id LIMIT ? OFFSET ?`)
  .all(...parameters, limit, offset);
 const total = db.prepare(`SELECT COUNT(*) AS n FROM media WHERE ${filter}`).get(...parameters).n;
 return {items: rows.map(row => describeRow(row, includePath)), total, offset, limit};
}

module.exports = {describeMedia, listMedia};
