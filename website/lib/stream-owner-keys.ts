import {env} from 'cloudflare:workers';
import {sealTorBoxToken} from './stream-torbox';

export async function isStreamOwner(userId:string) {
 return Boolean(await env.DB?.prepare("SELECT id FROM orbit_owner_claim WHERE id='owner' AND user_id=?")
  .bind(userId).first());
}

export async function importOwnerStreamKeys(userId: string) {
 const secret = env.STREAM_CREDENTIAL_SECRET;
 if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) return;
 const db = env.DB!;
 if (!await isStreamOwner(userId)) return;
 const {results} = await db.prepare('SELECT provider FROM orbit_stream_providers WHERE user_id=?')
  .bind(userId).all<{provider:string}>();
 const existing = new Set(results.map(row => row.provider));
 const keys = [
  ['orionoid', env.ORBIT_OWNER_ORION_KEY],
  ['torbox', env.ORBIT_OWNER_TORBOX_KEY],
  ['tmdb', env.ORBIT_OWNER_TMDB_KEY],
 ] as const;
 for (const [provider, key] of keys) {
  if (!key || !/^[A-Za-z0-9_.-]{16,256}$/.test(key) || existing.has(provider)) continue;
  const id = userId + ':' + provider;
  const sealed = await sealTorBoxToken(key, id, secret);
  await db.prepare(
   "INSERT OR IGNORE INTO orbit_stream_providers (id,user_id,provider,sealed_key) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM orbit_owner_claim WHERE id='owner' AND user_id=?)"
  ).bind(id, userId, provider, sealed, userId).run();
 }
}
