import {env} from 'cloudflare:workers';
import {digest, session} from './accounts';

export const syncHeaders = {'Cache-Control': 'private, no-store'};
export const deviceCode = /^[A-Z2-9]{10}$/;
const deviceToken = /^[a-f0-9]{64}$/;

export async function syncTables() {
  await env.DB!.batch([
    env.DB!.prepare(`CREATE TABLE IF NOT EXISTS orbit_sync_devices (
      id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, code_hash TEXT UNIQUE,
      label TEXT NOT NULL, user_id TEXT REFERENCES orbit_users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    )`),
    env.DB!.prepare(`CREATE TABLE IF NOT EXISTS orbit_sync_watch_later (
      user_id TEXT NOT NULL REFERENCES orbit_users(id) ON DELETE CASCADE,
      item_key TEXT NOT NULL, title TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, item_key)
    )`),
  ]);
}

export function readDeviceToken(request: Request) {
  const match = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/);
  return match && deviceToken.test(match[1]) ? match[1] : null;
}

export async function findSyncDevice(token: string) {
  return env.DB!.prepare(`SELECT d.id, d.user_id AS userId, d.expires_at AS expiresAt, u.username
    FROM orbit_sync_devices d
    LEFT JOIN orbit_users u ON u.id=d.user_id
    LEFT JOIN orbit_user_access a ON a.user_id=d.user_id
    WHERE d.token_hash=? AND d.expires_at>? AND COALESCE(a.blocked,0)=0
      AND (d.user_id IS NULL OR u.id IS NOT NULL)`)
    .bind(await digest(token), Date.now())
    .first<{id: string; userId: string | null; expiresAt: number; username: string | null}>();
}

export async function syncAccount(request: Request) {
  if (!request.headers.has('Authorization')) return (await session(request))?.id ?? null;
  const token = readDeviceToken(request);
  return token ? (await findSyncDevice(token))?.userId ?? null : null;
}

export function watchLaterKey(value: unknown): value is string {
  return typeof value === 'string' && /^imdb:(movie|tv):tt[0-9]{7,12}$/.test(value);
}
