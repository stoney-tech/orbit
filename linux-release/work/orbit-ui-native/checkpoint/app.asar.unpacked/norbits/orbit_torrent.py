#!/usr/bin/env python3
import json, os, re, signal, sys, time, unicodedata
from urllib.parse import parse_qsl, urlsplit
from norbits_torrent_search import search, indexer_config
from norbits_cache import Cache
from norbits_torbox import resolve as torbox_resolve, queue as torbox_queue, cached_hashes, NoMatchingFile, sign_file
from norbits_orion import search as orion_search, OrionError
from norbits_torbox_search import search as torbox_search

def interrupted(*_):
    raise KeyboardInterrupt()
signal.signal(signal.SIGTERM, interrupted)

def info_hash(item):
    return next((value.casefold() for key, value in parse_qsl(urlsplit(item['magnet']).query)
                 if key == 'xt' and value.casefold().startswith(('urn:btih:', 'urn:btmh:'))), '')

def title_words(value):
    normalized = unicodedata.normalize("NFKD", value.replace("'", "").replace("’", ""))
    plain = ''.join(ch for ch in normalized if not unicodedata.category(ch).startswith('M'))
    return re.findall(r'[^\W_]+', plain.casefold(), re.UNICODE)


def release_prefix(release, marker):
    # Release names usually separate words with dots or underscores. Ignore a
    # leading scene-group tag, but never match a title in the middle of a name.
    prefix = release[:marker].replace('_', ' ').replace('.', ' ')
    prefix = re.sub(r'^\s*\[[^\]]{1,60}\]\s*', '', prefix)
    return title_words(prefix)


def matches_movie(release, title, year):
    # Bare titles and release tags can reach verification. They cannot authorize playback.
    match = playback_file_filter({'title': title, 'year': year}, 0, 0)
    return bool(match({'name': release + '.mkv'}, '', False))


def episode_years(release, *, before_title=False):
    marker = re.search(r'(?i)(?<![a-z0-9])s\d{1,3}[ ._-]*e\d{1,4}(?![a-z0-9])', release)
    if not marker:
        return set()
    suffix = release[marker.end():]
    if before_title:
        suffix = re.split(r'[ ._]+-[ ._]+', suffix, maxsplit=1)[0]
    return {word for word in title_words(suffix) if re.fullmatch(r'(?:19|20)\d{2}', word)}


def matches_episode(release, title, year, season, episode):
    # A season pack can be checked by filename later, but an individual episode
    # must be the requested episode before its hash is sent to TorBox.
    # Use the same title, prefix-year and episode checks for numeric titles at discovery.
    # Eligibility permits inspection only. The file resolver still decides whether to sign.
    if episode_years(release):
        check = playback_file_filter({'title': title, 'year': year}, season, episode)
        return bool(check({'name': release + '.mkv'}, '', False))
    normalized = release.replace('_', ' ')
    marker = re.search(r'(?i)(?<![A-Za-z0-9])(?:s\d{1,2}(?:e\d{1,3}(?:e\d{1,3})*)?|\d{1,2}x\d{1,3})(?![A-Za-z0-9])', normalized)
    if not marker:
        return False
    words = release_prefix(release, marker.start())
    expected = title_words(title)
    if words[:len(expected)+1] == expected + ['group']:
        words.pop(len(expected))
    if len(words) == len(expected) + 1 and re.fullmatch(r'(?:19|20)\d{2}', words[-1]):
        if year and int(words[-1]) != year:
            return False
        words = words[:-1]
    if words != expected:
        return False
    token = marker.group().casefold()
    standard = re.fullmatch(r's(\d{1,2})((?:e\d{1,3})*)', token)
    if standard:
        episodes = [int(value) for value in re.findall(r'e(\d+)', standard.group(2))]
        return int(standard.group(1)) == season and (not episodes or episode in episodes)
    alternate = re.fullmatch(r'(\d{1,2})x(\d{1,3})', token)
    return bool(alternate and int(alternate.group(1)) == season and int(alternate.group(2)) == episode)


def eligible(items, excluded, year, is_episode, title, season=0, episode=0):
    found = []
    for item in sorted(items, key=lambda value: value['rank'], reverse=True):
        key = info_hash(item)
        if not key or key in excluded or item['poor_source']:
            continue
        release = item.get('title') or ''
        if is_episode:
            if not matches_episode(release, title, year, season, episode):
                continue
            if episode_years(release):
                item = dict(item, requires_choice=True)
        elif not matches_movie(release, title, year):
            continue
        found.append((key, item))
    return found

def progress(stage, **details):
    print(json.dumps({'stage':stage, **details}), flush=True)

class MissingIndexer(RuntimeError):
    pass


def candidates(request, cache=None):
    title = request['title'].strip()[:200]
    season, episode = int(request.get('season', 0)), int(request.get('episode', 0))
    year = int(request.get('year') or 0)
    excluded = set(request.get('excluded') or [])
    query = title + (f' S{season:02d}E{episode:02d}' if episode else '')
    configured = request.get('indexer') or indexer_config()
    endpoint = (request.get('indexer') or {}).get('url') or os.environ.get('NORBITS_PIRATEBAY_TORZNAB_URL') or os.environ.get('NORBITS_TORZNAB_URL') or configured.get('url')
    key = (request.get('indexer') or {}).get('api_key') if request.get('indexer') else os.environ.get('NORBITS_TORZNAB_KEY', configured.get('api_key', ''))
    cache = cache or Cache(None)
    if endpoint:
        try:
            source = 'Custom source' if request.get('indexer') else 'Indexer'
            progress('search', source=source)
            before = time.monotonic()
            key_hash = cache.key('torznab:'+endpoint+':'+str(key)+':'+query.casefold())
            results, hit = cache.search(key_hash, lambda: search(endpoint, key, query, title_query=title))
            progress('search-complete', source=source, cached=hit, elapsed=round(time.monotonic()-before,3), count=len(results))
            primary = eligible(results, excluded, year, bool(episode), title, season, episode)
            return [(key, item, source) for key, item in primary[:30]]
        except Exception:
            raise RuntimeError('The primary search service is unavailable') from None
    raise MissingIndexer('The primary search service is not configured')

def orion_candidates(request, cache):
    credentials=request.get('orionCredentials') or {}
    if credentials.get('unavailable'):raise OrionError('Orion credentials are unavailable. Unlock the desktop keyring and try again.')
    if not (credentials.get('token') or (credentials.get('appKey') and credentials.get('userKey'))):
        return []
    progress('search',source='Orion')
    key=cache.key('orion:'+json.dumps(credentials,sort_keys=True)+':'+str(request.get('imdbId'))+':'+str(request.get('season'))+':'+str(request.get('episode')))
    started=time.monotonic()
    values,hit=cache.search(key,lambda:orion_search(credentials,{**request,'excluded':[]}))
    excluded=set(request.get('excluded') or [])
    # Orion is keyed by IMDb ID; still validate named releases so an incorrect
    # or stale listing cannot create an unrelated torrent in the account.
    pairs=eligible([value[1] for value in values], excluded, int(request.get('year') or 0), bool(request.get('episode')), request['title'], int(request.get('season') or 0), int(request.get('episode') or 0))
    values=[(key,item,'Orion') for key,item in pairs]
    progress('search-complete',source='Orion',cached=hit,elapsed=round(time.monotonic()-started,3),count=len(values))
    return values

def choose(request):
    releases = candidates(request)
    if not releases:
        raise RuntimeError('No matching releases were found.')
    key, item, source = releases[0]
    return (key, item), source

def torbox_candidates(request, cache):
    token = request.get('torboxToken', '')
    if not token:
        return []
    progress('search', source='TorBox')
    key = cache.key('torbox-search-v1:' + token + ':' + str(request.get('imdbId')) + ':' + str(request.get('season')) + ':' + str(request.get('episode')))
    if cache.get('search-unavailable', key, 60) is not None:
        progress('search-unavailable', source='TorBox')
        return []
    started = time.monotonic()
    try:
        results, hit = cache.search(key, lambda: torbox_search(token, request))
    except RuntimeError:
        cache.put('search-unavailable', key, b'1', 100)
        raise
    pairs = eligible(results, set(request.get('excluded') or []), int(request.get('year') or 0),
                     bool(request.get('episode')), request['title'], int(request.get('season') or 0), int(request.get('episode') or 0))
    progress('search-complete', source='TorBox', cached=hit, elapsed=round(time.monotonic()-started, 3), count=len(pairs))
    return [(key, item, 'TorBox') for key, item in pairs[:30]]


STANDALONE_AUDIO = re.compile(r'(?:atmos|(?:[1-9]|1[0-6])ch)')
DTS_HD_MA = re.compile(r'\bdts hd ma (?:[12] 0|[2567] 1)\b')
AUDIO_LABEL = '(?:' + DTS_HD_MA.pattern + '|' + STANDALONE_AUDIO.pattern + ')'
MOVIE_TAG = re.compile(r'(?:\d{3,4}p|1080i|4k|web(?: ?(?:dl|rip))?|blu(?: ?ray)?|b[dr]rip|dvd(?: ?rip)?|dl|(?:aac|ddp?|eac3|ac3|dts|truehd|atmos|flac|opus) ?(?:2 ?[01]|[57] ?1)|' + AUDIO_LABEL + r'|dts|remux|hdtv|x26[45]|h ?26[45]|hevc|av1|hdr10)(?= |$)')
# VI can be a language tag, except at the start of the suffix or after Pt.
TECHNICAL_TOKENS = re.compile(r'\b(?:' + MOVIE_TAG.pattern + r'|[257] 1(?: [24])?|(?:8|10|12) bit|(?<= )(?<!\bpt )vi)\b')


def movie_sequel(name, request):
    words = title_words(re.split(r'[/\\]', name)[-1])
    titles = [title_words(t) for t in (request.get('title'), request.get('originalTitle')) if t]
    title = max((t for t in titles if words[:len(t)] == t), key=len, default=[])
    suffix = TECHNICAL_TOKENS.sub(' ', ' '.join(words[len(title):]))
    return bool(title and re.search(r'\b(?:part|chapter|volume|episode|(?:part|pt ?|chapter|vol(?:ume)?)?(?:[0-9]{1,3}|[ivxlcdm]+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand))\b', suffix))


def playback_file_filter(request, season, episode):
    """Check actual file identity before ranking by size. Listings are discovery hints."""
    year = str(request.get('year') or '')
    titles = [title_words(t) for t in (request.get('title'), request.get('originalTitle'))
              if isinstance(t, str) and title_words(t)]
    marker = re.compile(r'\b(?:s(\d{1,3}) *e(\d{1,4})|(\d{1,3})x(\d{1,4}))\b')

    def release_tag(words, review=False):
        suffix = ' '.join(words)
        tag = MOVIE_TAG.match(suffix)
        if not tag:
            return False
        if STANDALONE_AUDIO.fullmatch(tag.group()) or (not episode and DTS_HD_MA.search(suffix)):
            # A label can also start a longer title. Only allow metadata or a manual choice.
            return not episode and (review or all(re.fullmatch(r'(?:18|19|20)\d\d', token)
                                                  for token in TECHNICAL_TOKENS.sub(' ', suffix).split()))
        return True

    def folder_score(words, title):
        if words[:len(title)] != title:
            return 0
        rest = words[len(title):]
        if rest[:1] == ['group']:
            rest = rest[1:]
        if not rest or not re.fullmatch(r'(?:18|19|20)\d\d', rest[0]):
            return 0
        if year and rest[0] != year:
            return -1
        rest = rest[1:]
        if not rest or release_tag(rest) or (episode and rest in (
                [f's{season:02}'], ['season', str(season)], ['season', f'{season:02}'])):
            return 2 if year else 1
        return 0

    def matches(file, collection, only_video):
        kind = file.get('media_type')
        if kind in ('movie', 'tv') and kind != ('tv' if episode else 'movie'):
            return False
        if not titles or file.get('infected') or file.get('zipped'):
            return False
        *folders, name = re.split(r'[/\\]', str(file.get('name') or file.get('short_name') or ''))
        stem = name.rsplit('.', 1)[0]
        text = ' '.join(title_words(stem))
        imdb = re.search(r'\btt\d{5,12}\b', text)
        identified = imdb and request.get('imdbId')
        if identified and imdb.group() != str(request['imdbId']).casefold():
            return False
        if imdb:
            text = (text[:imdb.start()] + text[imdb.end():]).strip()
        if re.search(r'\b(?:sample|trailer|featurette|extras?|bonus)\b', text):
            return False
        codes = list(marker.finditer(text))
        suffix_years = set()
        if episode:
            if len(codes) != 1 or re.search(r'(?i)(?:e|x)\d+[ ._]*-[ ._]*(?!(?:19|20)\d{2}\b)e?\d+', stem):
                return False
            code = codes[0]
            if (int(code[1] or code[3]), int(code[2] or code[4])) != (season, episode):
                return False
            if re.match(r' e\d+\b', text[code.end():]):
                return False
            # A title after a dash cannot contradict a verified prefix year.
            suffix_years = episode_years(stem, before_title=True)
            text = text[:code.start()].strip()
        elif codes or re.search(r'\b(?:s\d+|s\d+e\d+\w*|season \d+)\b', text):
            return False
        folders.append(str(collection or ''))
        words = text.split()
        for title in titles:
            scores = [folder_score(title_words(folder), title) for folder in folders]
            folder = max(0, *scores) if -1 not in scores else 0
            if episode and not words and episode_years(stem) and -1 not in scores and any(title_words(f) == title for f in folders):
                return 4 if identified else 1
            if folder and ((episode and not words) or
                           (not episode and only_video and text in ('movie','main','feature','video'))):
                return 1 if suffix_years - {year} else folder
            if words[:len(title)] != title:
                continue
            rest = words[len(title):]
            if rest[:1] == ['group']:
                rest = rest[1:]
            dates = [word for word in rest if re.fullmatch(r'(?:18|19|20)\d\d', word)]
            if year and any(date != year for date in dates):
                continue
            dated = bool(year and dates)
            if -1 in scores and not dated:
                continue
            leading_year = bool(dates and rest[0] == dates[0])
            if leading_year:
                rest = rest[1:]
            review = not episode and movie_sequel(name, request)
            if rest and (not release_tag(rest, review) or leading_year and re.search(
                    r'\b(?:part|chapter|volume|episode) (?:\d+|[ivxlcdm]+)\b', ' '.join(rest))):
                continue
            if review:
                return 1
            if identified:
                return 4
            if suffix_years - {year}:
                return 1
            return 3 if dated else max(1, folder)
        return False
    return matches


class ChooseFile(RuntimeError):
    pass


def choose_file(names):
    progress('choose-file', files=names)
    try:
        return json.loads(sys.stdin.readline())
    except ValueError:
        return None


def resolve_request(request, token, cache, picker=None):
    # The order is intentional and shared by Play, retries, warm-up and downloads.
    # Search results are reused, but cache availability remains short-lived.
    request = {**request, 'torboxToken': token}
    season, episode = int(request.get('season') or 0), int(request.get('episode') or 0)
    mode = request.get('mode')
    deferred = {}
    file_matches = playback_file_filter(request, season, episode)
    seen, available, errors = set(), [], []
    missing_config = False
    for fetch in (torbox_candidates, orion_candidates, candidates):
        try:
            batch = [entry for entry in fetch(request, cache) if entry[0] not in seen]
        except MissingIndexer:
            missing_config = True
            continue
        except (RuntimeError, OrionError, OSError, ValueError, KeyError, TypeError):
            source = {torbox_candidates: 'TorBox', orion_candidates: 'Orion', candidates: 'Torznab'}[fetch]
            progress('search-unavailable', source=source)
            errors.append(source)
            continue
        seen.update(entry[0] for entry in batch)
        if not batch:
            continue
        progress('torbox-check', source=batch[0][2])
        try:
            if mode == 'warm':
                if cached_hashes(token, [key.removeprefix('urn:btih:') for key, _, _ in batch], cache):
                    return None
                continue
            resolved = torbox_resolve(token, batch, (season, episode) if episode else None, cache, file_matches=file_matches, deferred=deferred)
        except NoMatchingFile:
            continue
        except (OSError, ValueError, KeyError, TypeError):
            raise RuntimeError('TorBox could not check cached releases. Check your connection and account.') from None
        available.extend(batch)
        if resolved:
            if mode == 'queue':
                # A release became cached since the offer: it needs no download.
                progress('torbox-complete')
                return None
            return resolved
    if mode == 'warm':
        return None
    if deferred:
        choices = list(deferred.values())
        supported, years = [], set()
        requires_choice = False
        for i, (_, item, _, _, file) in enumerate(choices):
            name = str(file.get('name') or file.get('short_name') or '').split('/')[-1]
            if not episode and movie_sequel(name, request):
                requires_choice = True
            if episode and (episode_years(name) or item.get('requires_choice') or episode_years(item.get('title') or '')):
                requires_choice = True
            years.update(word for word in title_words(name) if re.fullmatch(r'(?:18|19|20)\d\d', word))
            size = file.get('size')
            if episode or file.get('media_type') == 'movie' or (type(size) is int and size >= 100 * 1024 * 1024):
                supported.append(i)
        index = supported[0] if len(supported) == 1 else 0
        if requires_choice or request.get('multipleYears') or len(years) > 1 or (len(supported) != 1 and (len(choices) > 1 or errors)):
            if not picker:
                raise ChooseFile('Choose a file.')
            names = []
            for *_, file in choices[:20]:
                name = str(file.get('name') or file.get('short_name') or '').split('/')[-1]
                names.append('Video' if token in name or 'token=' in name.lower() else name[:140])
            index = picker(names)
            if type(index) is not int or not 0 <= index < len(names):
                raise ChooseFile('Choose a file.')
        if mode == 'queue':
            progress('torbox-complete')
            return None
        try:
            result = sign_file(token, *choices[index])
        except (OSError, ValueError, KeyError, TypeError):
            raise RuntimeError('TorBox could not open the selected file.') from None
        if result:
            return result
        raise RuntimeError('TorBox did not return a playable file.')
    if not available:
        if errors:
            raise RuntimeError('Search unavailable: ' + ', '.join(errors) + '.')
        auth = request.get('orionCredentials') or {}
        if missing_config and not (auth.get('token') or (auth.get('appKey') and auth.get('userKey'))):
            raise RuntimeError('No external source is configured.')
        raise RuntimeError('No matching releases were found.')
    if mode == 'queue':
        # Only an explicit, desktop-authorized Download action reaches this mode.
        # Every provider has been checked for cached playback before adding one.
        try:
            torbox_queue(token, available, progress)
        except (OSError, ValueError, KeyError, TypeError):
            raise RuntimeError('TorBox could not queue or download this release. Check your account and connection.') from None
        return None
    raise RuntimeError('No matching cached TorBox release was found for this title or episode.')


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.readline())
        token = request.pop('torboxToken', '')
        if not token:
            raise RuntimeError('Connect TorBox in Settings → Connections before playing.')
        resolved = resolve_request(request, token, Cache(request.get('cachePath')), choose_file if request.get('interactive') else None)
        if resolved:
            key, item, source, url = resolved
            print(json.dumps({'release':key,'source':'TorBox','resolution':item.get('resolution')}),flush=True)
            print(json.dumps({'url':url,'provider':'torbox'}),flush=True)
            if request.get('mode') != 'prepare':
                while True: signal.pause()
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        print(json.dumps({'error': str(exc)[:300]}), flush=True)
        sys.exit(1)
