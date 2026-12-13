import {env} from 'cloudflare:workers';
import {boundedJson,digest,rateLimit,sameOrigin,session} from '../../../../lib/accounts';
import {importOwnerStreamKeys} from '../../../../lib/stream-owner-keys';
import {openTorBoxToken} from '../../../../lib/stream-torbox';

export const dynamic = 'force-dynamic';
const providers = ['torbox','imdb','tmdb'] as const;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const transferLifetime = 5 * 60_000;
const codePattern = /^[A-HJ-NP-Z2-9]{10}$/;
const proofPattern = /^[a-f0-9]{64}$/;
const reply = (body: unknown, status = 200) => Response.json(body, {
  status, headers: {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'},
});
const base64 = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))));

async function transferKey(value: unknown) {
  if (typeof value !== 'string' || value.length > 512 || !/^[A-Za-z0-9+/]+=*$/.test(value)) return null;
  try {
    const data = Uint8Array.from(atob(value), char => char.charCodeAt(0));
    const key = await crypto.subtle.importKey('spki',data,{name:'RSA-OAEP',hash:'SHA-256'},false,['wrapKey']);
    const algo = key.algorithm as RsaHashedKeyAlgorithm;
    return algo.modulusLength === 2048 ? key : null;
  } catch {return null;}
}

export async function POST(request: Request) {
  const db = env.DB;
  if (!db) return reply({error:'Orbit account transfer is unavailable.'},503);
  const body = await boundedJson(request,2048).catch(() => null) as Record<string,unknown> | null;
  if (!body || typeof body !== 'object') return reply({error:'Invalid transfer request.'},400);
  await db.prepare(`CREATE TABLE IF NOT EXISTS orbit_provider_transfers (
    proof_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL,
    user_id TEXT REFERENCES orbit_users(id) ON DELETE CASCADE, session_hash TEXT,
    expires_at INTEGER NOT NULL
  )`).run();
  const now = Date.now();

  if (body.action === 'register') {
    if (typeof body.proofHash !== 'string' || !proofPattern.test(body.proofHash) ||
        !(await transferKey(body.publicKey))) return reply({error:'Invalid transfer registration.'},400);
    if (!await rateLimit(request,'orbit-provider-transfer-register',12,60*60_000)) return reply({error:'Try again later.'},429);
    const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), byte => alphabet[byte & 31]).join('');
    const expiresAt = now + transferLifetime;
    const result = await db.batch([
      db.prepare('DELETE FROM orbit_provider_transfers WHERE expires_at<=?').bind(now),
      db.prepare(`INSERT OR IGNORE INTO orbit_provider_transfers
        (proof_hash,code_hash,public_key,expires_at) VALUES (?,?,?,?)`)
        .bind(body.proofHash,await digest(code),body.publicKey,expiresAt),
    ]);
    return result[1].meta.changes ? reply({code,expiresAt}) : reply({error:'Start a new transfer.'},409);
  }

  if (body.action === 'approve') {
    if (!sameOrigin(request)) return reply({error:'Invalid request origin.'},403);
    const user = await session(request);
    if (!user) return reply({error:'Sign in to Orbit first.'},401);
    if (typeof body.code !== 'string' || !codePattern.test(body.code) || body.confirm !== true) {
      return reply({error:'Confirm the transfer with the code shown by Orbit Android.'},400);
    }
    if (!await rateLimit(request,'orbit-provider-transfer-approve:'+user.id,8,60_000)) return reply({error:'Try again later.'},429);
    const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-orbit-session=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (!cookie) return reply({error:'Sign in to Orbit again.'},401);
    const update = await db.prepare(`UPDATE orbit_provider_transfers SET user_id=?,session_hash=?
      WHERE code_hash=? AND user_id IS NULL AND expires_at>?`)
      .bind(user.id,await digest(cookie),await digest(body.code),now).run();
    return update.meta.changes ? reply({approved:true}) : reply({error:'That code expired or was already approved.'},409);
  }

  if (body.action !== 'claim') return reply({error:'Invalid transfer action.'},400);
  const proof = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!proof) return reply({error:'Transfer proof required.'},401);
  const proofHash = await digest(proof);
  const transfer = await db.prepare(`SELECT public_key AS publicKey,user_id AS userId FROM orbit_provider_transfers
    WHERE proof_hash=? AND expires_at>?`).bind(proofHash,now).first<{publicKey:string;userId:string|null}>();
  if (!transfer) return reply({error:'The transfer expired or was already claimed.'},410);
  if (!transfer.userId) return reply({pending:true},202);
  const masterKey = env.STREAM_CREDENTIAL_SECRET;
  const publicKey = await transferKey(transfer.publicKey);
  if (!masterKey || !/^[a-f0-9]{64}$/i.test(masterKey) || !publicKey) {
    return reply({error:'Orbit could not unlock the saved provider credentials.'},503);
  }
  // Claim only while the exact browser session that approved this transfer is still active.
  const activeApproval = await db.prepare(`SELECT t.user_id FROM orbit_provider_transfers t
    JOIN orbit_sessions s ON s.token_hash=t.session_hash AND s.user_id=t.user_id
    LEFT JOIN orbit_user_access a ON a.user_id=t.user_id
    WHERE t.proof_hash=? AND t.expires_at>? AND s.expires_at>? AND COALESCE(a.blocked,0)=0`)
    .bind(proofHash,now,now).first();
  if (!activeApproval) return reply({error:'Sign in again to approve a new transfer.'},401);
  await importOwnerStreamKeys(transfer.userId);
  const {results} = await db.prepare(`SELECT provider,sealed_key AS sealed FROM orbit_stream_providers
    WHERE user_id=? AND provider IN ('torbox','imdb','tmdb') AND sealed_key<>''`)
    .bind(transfer.userId).all<{provider:typeof providers[number];sealed:string}>();
  const keys: Record<string,string> = {};
  for (const row of results) {
    if (!providers.includes(row.provider)) continue;
    keys[row.provider] = await openTorBoxToken(row.sealed,transfer.userId+':'+row.provider,masterKey);
  }
  const aes = await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey('raw',aes,publicKey,{name:'RSA-OAEP'});
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},aes,
    new TextEncoder().encode(JSON.stringify({keys})));
  const completedAt = Date.now();
  const claimed = await db.prepare(`DELETE FROM orbit_provider_transfers WHERE proof_hash=? AND user_id=? AND expires_at>?
    AND EXISTS (SELECT 1 FROM orbit_sessions s WHERE s.token_hash=orbit_provider_transfers.session_hash
      AND s.user_id=orbit_provider_transfers.user_id AND s.expires_at>?)
    AND NOT EXISTS (SELECT 1 FROM orbit_user_access a WHERE a.user_id=orbit_provider_transfers.user_id AND a.blocked=1)`)
    .bind(proofHash,transfer.userId,completedAt,completedAt).run();
  return claimed.meta.changes ? reply({version:1,wrapped:base64(wrapped),nonce:base64(nonce),payload:base64(encrypted)})
    : reply({error:'The transfer expired or was already claimed.'},410);
}
