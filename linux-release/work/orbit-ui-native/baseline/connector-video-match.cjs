// Desktop playback policy derived from stream-playback-lookup.ts.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.playbackLookup = playbackLookup;
exports.torBoxPlaybackEdition = torBoxPlaybackEdition;
exports.torBoxPlaybackMatch = torBoxPlaybackMatch;
function playbackLookup(value) {
    if (!value || typeof value !== 'object')
        return;
    const { title, originalTitle, year, season, episode } = value;
    if (!validTitle(title) || (originalTitle !== undefined && !validTitle(originalTitle)))
        return;
    if (year !== undefined && !integerInRange(year, 1870, 2100))
        return;
    if ((season !== undefined || episode !== undefined) &&
        (!integerInRange(season, 0, 999) || !integerInRange(episode, 1, 9999)))
        return;
    return { title: title.trim(), ...(typeof originalTitle === 'string' ? { originalTitle: originalTitle.trim() } : {}),
        year, season, episode, imdbId:typeof value.imdbId === "string" ? value.imdbId : undefined,
        multipleYears: value.multipleYears === true };
}
function validTitle(value) {
    return typeof value === 'string' && value.length <= 240 && !!words(value) && !/[\u0000-\u001f\u007f]/.test(value);
}
function integerInRange(value, min, max) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
const words = (name) => name.replace(/['’]/g, '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const yearMarker = /^(?:18[7-9]\d|19\d{2}|20\d{2}|2100)$/;
const standaloneAudio = /^(?:atmos|(?:[1-9]|1[0-6])ch)$/;
const dtsHdMa = /\bdts hd ma (?:[12] 0|[2567] 1)\b/;
const audioLabel = '(?:' + dtsHdMa.source + '|' + standaloneAudio.source.slice(1,-1) + ')';
const movieTag = new RegExp('(?:' +
    /\d{3,4}p|1080i|4k|web(?: ?(?:dl|rip))?|blu(?: ?ray)?|b[dr]rip|dvd(?: ?rip)?|dl|(?:aac|ddp?|eac3|ac3|dts|truehd|atmos|flac|opus) ?(?:2 ?[01]|[57] ?1)/.source +
    '|' + audioLabel + '|dts|remux|hdtv|x26[45]|h ?26[45]|hevc|av1|hdr10)');
const movieMarker = new RegExp('(?<!\\S)(?:' + yearMarker.source.slice(1,-1) + '|' + movieTag.source + ')(?!\\S)', 'gu');
// VI can be a language tag, except at the start of the suffix or after Pt.
const technicalTokens = new RegExp('\\b(?:' + movieTag.source + '|[257] 1(?: [24])?|(?:8|10|12) bit|(?<= )(?<!\\bpt )vi)\\b', 'g');
const episodeMarker = /(?<![\p{L}\p{N}])(?:s(\d{1,3})[ ._-]*e(\d{1,4})|(\d{1,3})x(\d{1,4}))(?![\p{L}\p{N}])/iu;
const seasonMarker = /(?<![\p{L}\p{N}])(?:season[ ._-]*|s)(\d{1,3})(?![\p{L}\p{N}])/iu;
const anotherEpisode = /^(?:[ ._]*-[ ._]*(?!(?:19|20)\d{2}\b)e?|[ ._]+e)\d{1,4}(?!\d|p)/iu;
const standaloneEpisode = /^(?:episode[ ._-]*|e)?(\d{1,4})(?![\p{L}\p{N}])/iu;
const supplementalVideo = /(?:^| )(?:sample|trailer|featurette|extras?)(?: |$)/;
const supplementalFolder = /^(?:samples?|trailers?|featurettes?|extras?|bonus(?: features)?)$/;
const sequelMarker = /\b(?:part|chapter|episode) (?:\d+|[ivxlcdm]+)\b/;
const multiEpisodeMarker = /\bs\d{1,3}(?:\s*e\d{1,4})+\b/;
const editionNames = /\b(?:director s cut|directors cut|extended(?: cut| edition)?|theatrical(?: cut| edition)?|unrated|uncut|special edition|final cut|alternate cut)\b/gu;
function releaseName(filename) {
    return filename.replace(/\.(?:mp4|m4v|mov|webm|mkv|avi)$/i, '')
        .replace(/^\s*(?:\[[^\]]{1,60}\]\s*)+/, tags => supplementalVideo.test(words(tags)) ? tags : '');
}
function canonicalTitle(value) {
    return value;
}
function titleTargets(lookup) {
    return [lookup.title, lookup.originalTitle].filter(Boolean).flatMap(title => [words(title), words(title)+' group']);
}
function datedSeries(prefix, targets, year) {
    const tail = prefix.lastIndexOf(' ');
    return tail > 0 && prefix.slice(tail + 1) === String(year) &&
        targets.includes(canonicalTitle(prefix.slice(0, tail)));
}
function torBoxPlaybackEdition(filename, collection, lookup) {
    const targets = titleTargets(lookup);
    const edition = (name) => {
        const normalized = canonicalTitle(words(releaseName(name)));
        if (targets.includes(normalized))
            return [];
        const title = targets.find(target => normalized.startsWith(target + ' '));
        return [...(title ? normalized.slice(title.length + 1) : normalized).matchAll(editionNames)]
            .map(match => match[0].split(' ')[0].replace(/^directors$/, 'director'));
    };
    return [...new Set([...(edition(filename)), ...edition(collection)])].sort().join(':');
}
// Inspect only the suffix of a matched title, ignoring split codec and audio tags.
function hasMovieSequel(filename, lookup) {
    if (lookup.episode !== undefined || !filename) return false;
    const name = words(releaseName(filename.split(/[\\/]/).pop()));
    const title = titleTargets(lookup).filter(t => name === t || name.startsWith(t + ' '))
        .sort((a,b) => b.length - a.length)[0];
    return !!title && /\b(?:part|chapter|volume|episode|(?:part|pt ?|chapter|vol(?:ume)?)?(?:[0-9]{1,3}|[ivxlcdm]+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand))\b/.test(name.slice(title.length + 1).replace(technicalTokens, ' '));
}
exports.hasMovieSequel = hasMovieSequel;

function movieMatch(name, targets, year, review = false) {
    const normalized = words(name);
    if (targets.includes(canonicalTitle(normalized)))
        return 1;
    for (const match of normalized.matchAll(movieMarker)) {
        const prefix = canonicalTitle(normalized.slice(0, match.index).trim());
        if (!targets.includes(prefix) && !targets.includes(prefix.replace(editionNames, '').trim()))
            continue;
        const suffix = normalized.slice(match.index);
        // A label can also start a longer title. Only allow metadata or a manual choice.
        if (!review && (standaloneAudio.test(match[0]) || dtsHdMa.test(suffix)) &&
            suffix.replace(technicalTokens, ' ').trim().split(/ +/).some(t => t && !yearMarker.test(t))) return 0;
        if (supplementalVideo.test(suffix) || (yearMarker.test(match[0]) && sequelMarker.test(suffix)) || episodeMarker.test(suffix) ||
            seasonMarker.test(suffix) || multiEpisodeMarker.test(suffix))
            return 0;
        const years = suffix.split(' ').filter(value => yearMarker.test(value));
        if (year && years.some(value => Number(value) !== year)) return -1;
        const releaseYear = years[0];
        if (!releaseYear)
            return 1;
        return year ? 3 : 1;
    }
    return 0;
}
// Technical tags never turn an episode title into a series year.
function episodeYears(filename, beforeTitle = false) {
    const marker = episodeMarker.exec(filename);
    if (!marker?.[1]) return [];
    const suffix = filename.slice(marker.index + marker[0].length);
    const evidence = beforeTitle ? suffix.split(/[ ._]+-[ ._]+/, 1)[0] : suffix;
    return words(evidence).split(' ').filter(word => /^(?:19|20)\d{2}$/.test(word));
}
exports.hasEpisodeYear = filename => episodeYears(filename ?? '').length > 0;

function torBoxPlaybackMatch(filename, collection, lookup, onlyVideo = false) {
    if ((lookup.season === undefined) !== (lookup.episode === undefined))
        return 0;
    const components = filename.split(/[\\/]/);
    const raw = releaseName(components.pop() ?? '');
    const id = words(raw).match(/\btt\d{5,12}\b/i)?.[0]?.toLowerCase();
    if (id && lookup.imdbId && id !== lookup.imdbId.toLowerCase()) return 0;
    const name = raw.replaceAll('_', ' ').replace(/\btt\d{5,12}\b/ig, ' ').trim();
    const verified = score => score && id && lookup.imdbId ? 4 : score;
    const folders = [collection, ...components].map(releaseName);
    const targets = titleTargets(lookup);
    if (components.some(folder => supplementalFolder.test(words(folder))))
        return 0;
    if (lookup.episode !== undefined) {
        const match = episodeMarker.exec(name);
        const short = match ? undefined : standaloneEpisode.exec(name);
        if ((!match && !short) || Number(match?.[2] ?? match?.[4] ?? short?.[1]) !== lookup.episode)
            return 0;
        if (match && Number(match[1] ?? match[3]) !== lookup.season)
            return 0;
        const marker = match ?? short;
        const suffix = name.slice(marker.index + marker[0].length);
        if (episodeMarker.test(suffix) || anotherEpisode.test(suffix) || supplementalVideo.test(words(suffix)))
            return 0;
        const ambiguous = episodeYears(name, true)
            .some(year => Number(year) !== lookup.year);
        const prefix = words(name.slice(0, marker.index));
        const series = value => {
            if (targets.includes(canonicalTitle(value))) return 1;
            const tail = value.split(' ').at(-1);
            if (!yearMarker.test(tail) || !targets.includes(canonicalTitle(value.slice(0, -5)))) return 0;
            return !lookup.year ? 1 : datedSeries(value, targets, lookup.year) ? 3 : -1;
        };
        const direct = series(prefix);
        if (prefix && direct <= 0) return 0;
        // An explicit episode supplies its own season. A bare episode needs a season folder.
        if (direct === 3) return verified(ambiguous ? 1 : 3);
        let evidence = direct, season = !!match;
        for (const folder of folders) {
            const group = seasonMarker.exec(folder) ?? episodeMarker.exec(folder);
            if (group) {
                if (Number(group[1] ?? group[3]) !== lookup.season)
                    return 0;
                season = true;
            }
            const folderScore = series(words(group ? folder.slice(0, group.index) : folder));
            if (folderScore < 0) return 0;
            evidence = Math.max(evidence, Math.min(2, folderScore));
        }
        return season && evidence ? verified(ambiguous ? 1 : evidence) : 0;
    }
    const matchMovie = value => movieMatch(value, targets, lookup.year);
    const review = hasMovieSequel(name, lookup);
    const confidence = movieMatch(name, targets, lookup.year, review);
    if (confidence === 3) return review ? 1 : verified(confidence);
    if (confidence < 0)
        return 0;
    const folderConfidence = folders.map(matchMovie);
    const verifiedFolder = folderConfidence.some(score => score >= 2);
    if (folderConfidence.includes(-1))
        return 0;
    if (confidence)
        return review ? 1 : verified(Math.max(confidence, verifiedFolder ? 2 : 0));
    if (!onlyVideo || !/^(?:movie|feature|main|video)(?: \d(?:\d)?)?$/.test(words(name)))
        return 0;
    return verifiedFolder ? 2 : 0;
}

// Apply this only to exact title candidates whose identity was not settled by a year or ID.
exports.yearlessChoice = function yearlessChoice(files, lookup, complete) {
    if (lookup.multipleYears || files.some(file => file.requiresChoice || exports.hasEpisodeYear(file.filename) || hasMovieSequel(file.filename, lookup))) return;
    const years = new Set();
    for (const file of files) {
        const name = words(releaseName(file.filename ?? ''));
        const title = titleTargets(lookup).find(target => name.startsWith(target + ' '));
        const date = title && name.slice(title.length + 1).split(' ').find(word => yearMarker.test(word));
        if (date) years.add(date);
    }
    if (years.size > 1) return;
    const supported = files.filter(file => lookup.episode !== undefined ||
        file.mediaType === 'movie' || file.bytes >= 100 * 1024 * 1024);
    if (supported.length === 1) return supported[0];
    if (complete && files.length === 1) return files[0];
};
