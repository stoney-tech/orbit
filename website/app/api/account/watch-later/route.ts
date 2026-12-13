import {env} from 'cloudflare:workers';
import {boundedJson, sameOrigin} from '../../../../lib/accounts';
import {syncAccount, syncHeaders, syncTables, watchLaterKey} from '../../../../lib/account-sync';

const reply = (body: unknown, status = 200) => Response.json(body, {status, headers: syncHeaders});

export async function GET(request: Request) {
  await syncTables();
  const userId = await syncAccount(request);
  if (!userId) return reply({error: 'Connect your Orbit account first.'}, 401);
  const {results} = await env.DB!.prepare(`SELECT item_key AS key, title, updated_at AS updatedAt
    FROM orbit_sync_watch_later WHERE user_id=? ORDER BY updated_at DESC, item_key`).bind(userId).all();
  return reply({items: results});
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return reply({error: 'Invalid request origin.'}, 403);
  await syncTables();
  const userId = await syncAccount(request);
  if (!userId) return reply({error: 'Connect your Orbit account first.'}, 401);
  const body = await boundedJson(request, 2048).catch(() => null) as Record<string, unknown> | null;
  if (!body || !watchLaterKey(body.key) || typeof body.saved !== 'boolean') {
    return reply({error: 'Invalid Watch Later change.'}, 400);
  }
  if (!body.saved) {
    await env.DB!.prepare('DELETE FROM orbit_sync_watch_later WHERE user_id=? AND item_key=?')
      .bind(userId, body.key).run();
    return reply({ok: true});
  }
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 240) return reply({error: 'Invalid title.'}, 400);
  const result = await env.DB!.prepare(`INSERT INTO orbit_sync_watch_later (user_id,item_key,title,updated_at)
    SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM orbit_sync_watch_later WHERE user_id=?) < 500
    ON CONFLICT(user_id,item_key) DO NOTHING`)
    .bind(userId, body.key, title, Date.now(), userId).run();
  if (!result.meta.changes) {
    const existing = await env.DB!.prepare('SELECT 1 FROM orbit_sync_watch_later WHERE user_id=? AND item_key=?')
      .bind(userId, body.key).first();
    if (!existing) return reply({error: 'Watch Later is full.'}, 409);
  }
  return reply({ok: true});
}
