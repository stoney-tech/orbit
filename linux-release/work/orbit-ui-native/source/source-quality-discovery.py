"""Run the installed resolver's provider stages and cached-only association."""

from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import re
import runpy
import sys


def emit(**values):
    print(json.dumps(values), flush=True)


def provider_batch(search, request, cache, errors):
    progress = StringIO()
    failure = None
    try:
        with redirect_stdout(progress):
            batch = search(request, cache)
    except errors as error:
        batch, failure = [], error
    state = None
    for line in progress.getvalue().splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        stage, source = event.get('stage'), event.get('source')
        if stage not in ('search', 'search-complete', 'search-unavailable') or source not in (
                'TorBox', 'Orion', 'Torznab', 'Indexer', 'Custom source'):
            continue
        state = stage
        details = {}
        for field in ('elapsed', 'count'):
            value = event.get(field)
            if type(value) in (float, int) and 0 <= value < 1_000_000:
                details[field] = value
        if type(event.get('cached')) is bool:
            details['cached'] = event['cached']
        emit(stage=stage, source=source, **details)
    return batch, failure, state


def enumerate_cached(request, token, resolver, api):
    cache = resolver['Cache'](request.get('cachePath'))
    candidates = {}
    incomplete = False
    unconfigured = set()
    errors = (RuntimeError, resolver['OrionError'], OSError, ValueError, KeyError, TypeError)
    for name, label in [('torbox_candidates', 'TorBox'), ('orion_candidates', 'Orion'), ('candidates', 'Torznab')]:
        if label == 'Orion':
            auth = request.get('orionCredentials') or {}
            if not (auth.get('unavailable') or auth.get('token') or (auth.get('appKey') and auth.get('userKey'))):
                unconfigured.add(label)
                emit(stage='search-unconfigured', source=label)
                continue
            emit(stage='orion-query-window', source=label)
        batch, failure, status = provider_batch(resolver[name], request, cache, errors)
        no_explicit_indexer = not request.get('indexer') and failure is None and not batch
        no_configured_indexer = isinstance(failure, RuntimeError) and str(failure).endswith(
            'The primary search service is not configured')
        if label == 'Torznab' and status is None and (no_explicit_indexer or no_configured_indexer):
            unconfigured.add(label)
            emit(stage='search-unconfigured', source=label)
            continue
        # The installed Torznab resolver signals an ordinary empty search after emitting a completed event.
        if status == 'search-unavailable' or failure is not None and not (label == 'Torznab' and status == 'search-complete'):
            if status != 'search-unavailable':
                emit(stage='search-unavailable', source=label)
            incomplete = True
            continue
        limit = 20 if label == 'Orion' else 30
        if len(batch) >= limit:
            incomplete = True
            emit(stage='search-incomplete', source=label, count=limit)
        for key, release, source in batch[:limit]:
            if re.fullmatch(r'urn:btih:[a-f0-9]{40}', key):
                source = source if source in ('TorBox', 'Orion', 'Torznab', 'Indexer', 'Custom source') else label
                candidates.setdefault(key[9:], (release, source))
    unconfigured = unconfigured == {'Orion', 'Torznab'}
    if not candidates:
        emit(candidates=[], incomplete=incomplete, unconfigured=unconfigured, cacheMiss=False)
        return
    emit(stage='torbox-check', source='TorBox')
    data = api(token, 'checkcached', query={'format': 'list', 'list_files': 'true'},
               body=json.dumps({'hashes': list(candidates)}).encode(), content_type='application/json')
    if isinstance(data, dict):
        data = [{**value, 'hash': key} for key, value in data.items() if isinstance(value, dict)]
    if not isinstance(data, list):
        raise ValueError('Unexpected cache result')
    if len(data) > 100:
        incomplete = True
        emit(stage='search-incomplete', source='TorBox', count=100)
    results = []
    for row in data[:100]:
        if not isinstance(row, dict) or row.get('cached') is False:
            continue
        key = str(row.get('hash', '')).lower()
        candidate = candidates.get(key)
        if not candidate:
            continue
        release, source = candidate
        files = row.get('files')
        if isinstance(files, list):
            if len(files) > 1000:
                incomplete = True
                emit(stage='search-incomplete', source='TorBox', count=1000)
            files = [str(file.get('name') or file.get('short_name') or '')[-310:] for file in files[:1000]
                     if isinstance(file, dict) and file.get('infected') is not True and file.get('zipped') is not True]
            files = [file for file in files if file.lower().endswith(('.mp4','.mkv','.m4v','.webm','.avi','.mov'))]
        results.append(dict(hash=key, name=str(release.get('title') or '')[:250], source=source, cachedFiles=files))
    if not results and not incomplete:
        emit(stage='torbox-unavailable', source='TorBox')
    emit(candidates=results, incomplete=incomplete, unconfigured=unconfigured, cacheMiss=not results)


def main():
    script = Path(sys.argv[1]).resolve()
    sys.path.insert(0, str(script.parent))
    resolver = runpy.run_path(str(script))
    from norbits_torbox import api, multipart
    request = json.loads(sys.stdin.readline(64 * 1024))
    token = request.get('torboxToken')
    if not token:
        emit(error='Connect TorBox in Settings → Connections before playing.')
        return
    if request.get('operation') == 'associate':
        torrent = request.get('hash')
        if not isinstance(torrent, str) or not re.fullmatch(r'[a-f0-9]{40}', torrent):
            raise ValueError('Invalid release')
        body, encoding = multipart({'magnet': 'magnet:?xt=urn:btih:' + torrent,
            'add_only_if_cached': 'true', 'allow_zip': 'false', 'seed': '0'})
        result = api(token, 'createtorrent', body=body, content_type=encoding)
        identifier = result.get('torrent_id') if isinstance(result, dict) else None
        if type(identifier) is not int or identifier <= 0:
            raise ValueError('Unconfirmed cached release')
        emit(torrentId=identifier)
    else:
        enumerate_cached(request, token, resolver, api)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        emit(error='TorBox could not verify this source. Check your connection and account.')
