import {env} from 'cloudflare:workers';
import {digest, equal, hex} from '../../../../lib/accounts';
import {decodeLegacyIndex, legacyLibraryKey, legacyLibraryMaxBytes} from '../../../../lib/legacy-library';

export const dynamic = 'force-dynamic';

export async function PUT(request: Request) {
  const reply = (status: number) => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});
  const setting = (env as typeof env & {ORBIT_LIBRARY_RESTORE?: string}).ORBIT_LIBRARY_RESTORE;
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!setting || !bearer || !env.DB || !env.BUCKET) return reply(404);
  let restore: {tokenHash: string; archiveHash: string; bytes: number; expiresAt: number};
  try { restore = JSON.parse(setting); } catch { return reply(404); }
  if (!restore || !Number.isSafeInteger(restore.expiresAt) || restore.expiresAt <= Date.now() ||
      typeof restore.tokenHash !== 'string' || !equal(await digest(bearer), restore.tokenHash)) return reply(404);
  if (!await env.DB.prepare("SELECT 1 FROM orbit_owner_claim WHERE id='owner' AND user_id IS NOT NULL").first()) return reply(409);
  if (!Number.isSafeInteger(restore.bytes) || restore.bytes <= 4 || restore.bytes > legacyLibraryMaxBytes ||
      Number(request.headers.get('Content-Length')) !== restore.bytes || !request.body) return reply(400);

  const existing = await env.BUCKET.head(legacyLibraryKey);
  if (existing) return reply(existing.customMetadata?.sha256 === restore.archiveHash ? 204 : 409);

  const bytes = new Uint8Array(restore.bytes);
  const reader = request.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (offset + next.value.byteLength > bytes.byteLength) return reply(400);
      bytes.set(next.value, offset);
      offset += next.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (offset !== bytes.byteLength || hex(await crypto.subtle.digest('SHA-256', bytes)) !== restore.archiveHash) return reply(400);
  try { decodeLegacyIndex(bytes.buffer, bytes.byteLength); } catch { return reply(400); }
  const object = await env.BUCKET.put(legacyLibraryKey, bytes, {
    onlyIf: {etagDoesNotMatch: '*'}, customMetadata: {sha256: restore.archiveHash},
  });
  if (!object && (await env.BUCKET.head(legacyLibraryKey))?.customMetadata?.sha256 !== restore.archiveHash) return reply(409);
  return reply(204);
}
