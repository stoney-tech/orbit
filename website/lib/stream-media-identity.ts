type MediaKind = 'movie' | 'tv';

export type StreamMediaIdentityClaim = {
 /** Stable key in the caller's source namespace. */
 key: string;
 type: MediaKind;
 imdbId?: string;
};

type ConfirmedClaim = StreamMediaIdentityClaim & {imdbId: string};

export type StreamMediaIdentityIndex = ReadonlyMap<string, ConfirmedClaim | null>;

export type StreamMediaIdentityResolution =
 | {status: 'matched'; key: string}
 | {status: 'unverified' | 'ambiguous'; key: string};

export function normalizeStreamImdbId(value: unknown): string | undefined {
 if (typeof value !== 'string' || value.length > 32) return;
 const id = value.trim().toLowerCase();
 if (/^tt\d{7,16}$/.test(id) && /[1-9]/.test(id)) return id;
}

/** Build this index from trusted adapter records, before adding custom-feed claims. */
export function buildStreamMediaIdentityIndex(canonical: readonly StreamMediaIdentityClaim[]): StreamMediaIdentityIndex {
 const byImdb = new Map<string, ConfirmedClaim | null>();
 const byKey = new Map<string, ConfirmedClaim>();
 const conflictingKeys = new Set<string>();
 for (const claim of canonical) {
  const imdbId = normalizeStreamImdbId(claim.imdbId);
  if (!imdbId || !claim.key) continue;
  const previous = byKey.get(claim.key);
  if (previous && (previous.imdbId !== imdbId || previous.type !== claim.type)) conflictingKeys.add(claim.key);
  byKey.set(claim.key, {...claim, imdbId});
  const indexed = byImdb.get(imdbId);
  if (indexed === undefined) byImdb.set(imdbId, {...claim, imdbId});
  else if (indexed && (indexed.key !== claim.key || indexed.type !== claim.type)) byImdb.set(imdbId, null);
 }
 for (const [imdbId, claim] of byImdb) {
  if (claim && conflictingKeys.has(claim.key)) byImdb.set(imdbId, null);
 }
 return byImdb;
}

/** A feed claim may join an independently confirmed title. Otherwise it keeps its own key. */
export function resolveStreamMediaIdentity(
 candidate: StreamMediaIdentityClaim,
 canonical: StreamMediaIdentityIndex,
): StreamMediaIdentityResolution {
 const imdbId = normalizeStreamImdbId(candidate.imdbId);
 const confirmed = imdbId ? canonical.get(imdbId) : undefined;
 if (confirmed === undefined) return {status:'unverified', key:candidate.key};
 if (confirmed === null || confirmed.type !== candidate.type) return {status:'ambiguous', key:candidate.key};
 return {status:'matched', key:confirmed.key};
}
