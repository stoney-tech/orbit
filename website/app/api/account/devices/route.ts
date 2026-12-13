import {env} from 'cloudflare:workers';
import {boundedJson, digest, rateLimit, sameOrigin, session} from '../../../../lib/accounts';
import {deviceCode, findSyncDevice, readDeviceToken, syncHeaders, syncTables} from '../../../../lib/account-sync';

const minute = 60_000;
const day = 24 * 60 * minute;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const reply = (body: unknown, status = 200) => Response.json(body, {status, headers: syncHeaders});

export async function GET(request: Request) {
  await syncTables();
  if (request.headers.has('Authorization')) {
    const token = readDeviceToken(request);
    const device = token && await findSyncDevice(token);
    if (!device) return reply({error: 'Device approval expired or was revoked.'}, 401);
    return reply({approved: !!device.userId, username: device.username, expiresAt: device.expiresAt});
  }
  const user = await session(request);
  if (!user) return reply({error: 'Sign in to Orbit first.'}, 401);
  const {results} = await env.DB!.prepare(`SELECT id, label, expires_at AS expiresAt FROM orbit_sync_devices
    WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC LIMIT 50`).bind(user.id, Date.now()).all();
  return reply({devices: results});
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return reply({error: 'Invalid request origin.'}, 403);
  const body = await boundedJson(request, 2048).catch(() => null) as Record<string, unknown> | null;
  if (!body) return reply({error: 'Invalid device request.'}, 400);
  await syncTables();
  const now = Date.now();
  if (body.action === 'register') {
    if (typeof body.tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.tokenHash)) {
      return reply({error: 'Invalid device registration.'}, 400);
    }
    if (!await rateLimit(request, 'orbit-sync-register', 12, 60 * minute)) {
      return reply({error: 'Try again later.'}, 429);
    }
    const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), byte => alphabet[byte & 31]).join('');
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) || 'Orbit Desktop' : 'Orbit Desktop';
    const expiresAt = now + 10 * minute;
    await env.DB!.batch([
      env.DB!.prepare('DELETE FROM orbit_sync_devices WHERE expires_at<=?').bind(now),
      env.DB!.prepare(`INSERT INTO orbit_sync_devices (id,token_hash,code_hash,label,expires_at)
        VALUES (?,?,?,?,?)`).bind(crypto.randomUUID(), body.tokenHash, await digest(code), label, expiresAt),
    ]);
    return reply({code, expiresAt});
  }
  if (body.action === 'disconnect' && request.headers.has('Authorization')) {
    const token = readDeviceToken(request);
    if (!token) return reply({error: 'Invalid device token.'}, 401);
    await env.DB!.prepare('DELETE FROM orbit_sync_devices WHERE token_hash=?').bind(await digest(token)).run();
    return reply({ok: true});
  }
  const user = await session(request);
  if (!user) return reply({error: 'Sign in to Orbit first.'}, 401);
  if (body.action === 'approve' && typeof body.code === 'string' && deviceCode.test(body.code)) {
    if (!await rateLimit(request, 'orbit-sync-approve-' + user.id, 8, minute)) {
      return reply({error: 'Try again later.'}, 429);
    }
    const result = await env.DB!.prepare(`UPDATE orbit_sync_devices SET user_id=?, code_hash=NULL, expires_at=?
      WHERE code_hash=? AND user_id IS NULL AND expires_at>?
      AND (SELECT COUNT(*) FROM orbit_sync_devices WHERE user_id=? AND expires_at>?) < 50`)
      .bind(user.id, now + 90 * day, await digest(body.code), now, user.id, now).run();
    return result.meta.changes ? reply({ok: true}) : reply({error: 'Code expired, already used, or device limit reached.'}, 409);
  }
  if (body.action === 'revoke' && typeof body.id === 'string') {
    await env.DB!.prepare('DELETE FROM orbit_sync_devices WHERE user_id=? AND id=?').bind(user.id, body.id).run();
    return reply({ok: true});
  }
  return reply({error: 'Invalid device request.'}, 400);
}
