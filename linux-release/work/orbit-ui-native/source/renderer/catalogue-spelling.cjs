// Catalogue presentation only. A match always refers to a real item supplied by the caller.
const queryLimit = 160;
const candidateLimit = 4096;
const aliasLimit = 6;
const suggestionLimit = 3;
const yearSuffix = / (?:\(((?:18|19|20)[0-9]{2})\)|\[((?:18|19|20)[0-9]{2})\]|((?:18|19|20)[0-9]{2}))$/;
const episodeSuffix = / (?:s([0-9]{1,3}) ?e([0-9]{1,4})|([0-9]{1,3})x([0-9]{1,4})|season ([0-9]{1,3}) episode ([0-9]{1,4}))$/i;
const editionWords = new Set(['episode', 'season', 'part', 'chapter', 'volume', 'cour']);
const romanEdition = /^(?=.)m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/;
const editionNumbers = new Set([
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
]);

function parse(original) {
  let title = original.replace(/[\s\p{Z}]+/gu, ' ').trim();
  let year = null, season = null, episode = null, titleMayIncludeYear = false;
  for (let pass = 0; pass < 2; pass++) {
    const coordinates = season == null ? episodeSuffix.exec(title) : null;
    const dated = year == null ? yearSuffix.exec(title) : null;
    if (coordinates) {
      const [nextSeason, nextEpisode] = coordinates.slice(1).filter(Boolean).map(Number);
      if (nextEpisode > 0) {
        season = nextSeason;
        episode = nextEpisode;
        title = title.slice(0, coordinates.index);
      }
    } else if (dated) {
      year = Number(dated[1] || dated[2] || dated[3]);
      titleMayIncludeYear = Boolean(dated[3]);
      title = title.slice(0, dated.index);
    }
  }
  // "Blade Runner 2049" could be a literal title. Ask for it literally first.
  const providerTerm = titleMayIncludeYear ? `${title} ${year}` : title;
  return {original, providerTerm, title, year, season, episode, titleMayIncludeYear, exactIdentifier: /^tt[0-9]+$/i.test(title)};
}

function words(value) {
  const lower = value.toLowerCase();
  if (/^[\x20-\x7e]+$/.test(lower)) return lower.replace(/[^a-z0-9]+/g, ' ').trim();
  return lower.normalize('NFKD')
    .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// An optional second query, to be used only after a successful miss without a credible record.
function retryTerm(query) {
  if (query.exactIdentifier || query.providerTerm.length < 4 || query.providerTerm.length > queryLimit) return null;
  const normalized = words(query.title);
  if (Array.from(normalized.replaceAll(' ', '')).length < 4) return null;
  const normalizedRetry = query.titleMayIncludeYear || query.providerTerm.toLowerCase() !== normalized ? normalized : null;
  let repeated;
  for (const token of normalized.matchAll(/\S+/gu)) {
    if (Array.from(token[0]).length < 5) continue;
    for (const duplicate of token[0].matchAll(/(\p{L})\1+/gu)) {
      if (repeated) return normalizedRetry;
      repeated = {start: token.index + duplicate.index, length: duplicate[1].length};
    }
  }
  if (repeated) {
    return normalized.slice(0, repeated.start) + normalized.slice(repeated.start + repeated.length);
  }
  return normalizedRetry;
}

function key(value, matchingLengths) {
  const normalized = words(value);
  const compact = normalized.replaceAll(' ', '');
  // Avoid building token signatures for distant titles in the local catalogue.
  if (matchingLengths && !/[\ud800-\udbff]/.test(compact) &&
      !matchingLengths.some(length => Math.abs(compact.length - length) <= 2)) return null;
  const tokens = normalized.split(' ');
  return {
    letters: Array.from(compact),
    numbers: normalized.match(/\p{Nd}+/gu) ?? [],
    editions: tokens.filter((word, index) => {
      const explicitEdition = editionWords.has(tokens[index - 1]);
      return (explicitEdition && editionNumbers.has(word)) ||
        ((explicitEdition || index === tokens.length - 1) && romanEdition.test(word));
    }),
  };
}

const same = (left, right) => left.length === right.length && left.every((item, index) => item === right[index]);

function distance(query, candidate) {
  if (!same(query.numbers, candidate.numbers) || !same(query.editions, candidate.editions)) return null;
  const left = query.letters;
  const right = candidate.letters;
  if (same(left, right)) return 0;
  const longest = Math.max(left.length, right.length);
  if (Math.min(left.length, right.length) < 4) return null;
  const limit = longest >= 10 ? 2 : 1;
  if (Math.abs(left.length - right.length) > limit) return null;
  if (longest <= 5 && left[0] !== right[0] && !(left[0] === right[1] && left[1] === right[0])) return null;
  const edits = editDistance(left, right, limit);
  return edits <= limit ? edits : null;
}

function editDistance(left, right, limit) {
  // Optimal string alignment with a narrow band. Compare only viable one- or two-edit paths.
  const outside = limit + 1;
  let twoBack = new Uint8Array(right.length + 1).fill(outside);
  let previous = Uint8Array.from({length: right.length + 1}, (_, column) => Math.min(column, outside));
  let current = new Uint8Array(right.length + 1).fill(outside);
  for (let row = 1; row <= left.length; row++) {
    const first = Math.max(1, row - limit);
    const last = Math.min(right.length, row + limit);
    current[first - 1] = first === 1 ? Math.min(row, outside) : outside;
    if (last < right.length) current[last + 1] = outside;
    for (let column = first; column <= last; column++) {
      const swap = row > 1 && column > 1 &&
        left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1];
      current[column] = Math.min(
        current[column - 1] + 1, previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
        swap ? twoBack[column - 2] + 1 : outside,
      );
    }
    const reuse = twoBack;
    twoBack = previous;
    previous = current;
    current = reuse;
  }
  return previous[right.length];
}

// Ordinary partial/provider matches are absent here. Keep them in the existing results
// and preserve the provider's order within ties.
function rank(query, candidates) {
  if (query.exactIdentifier || query.providerTerm.length < 2 || query.providerTerm.length > queryLimit) return [];
  const titleKey = key(query.title);
  if (!titleKey.letters.length) return [];
  const literalKey = query.titleMayIncludeYear ? key(query.providerTerm) : null;
  const matchingLengths = literalKey ? [titleKey.letters.length, literalKey.letters.length] : [titleKey.letters.length];
  const seen = new Set();
  const matches = [];
  for (const candidate of candidates.slice(0, candidateLimit)) {
    const wrongEpisode = query.season != null && (!candidate.series ||
      (candidate.season != null && candidate.season !== query.season) ||
      (candidate.episode != null && candidate.episode !== query.episode));
    const wrongYear = !literalKey && query.year != null && query.year !== candidate.year;
    if (wrongEpisode || wrongYear || !candidate.key || seen.has(candidate.key)) continue;
    seen.add(candidate.key);
    let minimum = Infinity;
    for (const title of [candidate.title, ...(candidate.aliases ?? []).slice(0, aliasLimit)]) {
      if (typeof title !== 'string' || !title.trim() || title.length > queryLimit * 2) continue;
      const titleKeyForMatch = key(title, matchingLengths);
      if (!titleKeyForMatch) continue;
      const dated = query.year == null || query.year === candidate.year ? distance(titleKey, titleKeyForMatch) : null;
      const literal = literalKey ? distance(literalKey, titleKeyForMatch) : null;
      minimum = Math.min(minimum, dated ?? Infinity, literal ?? Infinity);
      if (minimum === 0) break;
    }
    if (minimum < Infinity) matches.push({value: candidate.value, exact: minimum === 0 &&
      (query.season == null || candidate.season === query.season && candidate.episode === query.episode), distance: minimum});
  }
  return matches.sort((left, right) => left.distance - right.distance);
}

function suggestions(ranked) {
  return ranked.some(match => match.exact) ? [] : ranked.slice(0, suggestionLimit).map(match => match.value);
}

module.exports = {parse, retryTerm, rank, suggestions};
