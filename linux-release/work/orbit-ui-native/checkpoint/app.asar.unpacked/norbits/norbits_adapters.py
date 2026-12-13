"""Release adapters for configured YTS and Torznab services."""
import json
import os
import re
from urllib.parse import parse_qsl, urlencode, urlsplit
from urllib.request import Request, urlopen

from norbits_torrent_search import rank_release, search, indexer_config


def yts_search(query, height=1080):
    endpoint = os.environ.get('NORBITS_YTS_URL', 'https://yts.pw')
    parsed = urlsplit(endpoint)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError('Use an HTTPS YTS base URL without credentials.')
    url = endpoint.rstrip('/') + '/api/v2/list_movies.json?' + urlencode({
        'query_term': query, 'limit': 50,
    })
    with urlopen(Request(url, headers={'User-Agent': 'NorbitsAutoStream/1.0'}), timeout=20) as response:
        raw = response.read(8 * 1024 * 1024 + 1)
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError('YTS response exceeds 8 MiB.')
    payload = json.loads(raw)
    if payload.get('status') != 'ok':
        raise ValueError('YTS search failed.')
    results = []
    for movie in (payload.get('data') or {}).get('movies') or []:
        title = movie.get('title', '')
        if not all(word in title.casefold() for word in re.findall(r'\w+', query.casefold())):
            continue
        for torrent in movie.get('torrents') or []:
            info_hash = torrent.get('hash', '')
            if not re.fullmatch(r'[a-fA-F0-9]{40}', info_hash):
                continue
            release_title = ' '.join(str(value) for value in (
                title, movie.get('year', ''), torrent.get('quality', ''), torrent.get('type', ''),
            ))
            results.append(rank_release({
                'title': release_title, 'catalog_title': title, 'year': movie.get('year'),
                'magnet': 'magnet:?' + urlencode({'xt': 'urn:btih:' + info_hash, 'dn': release_title}),
                'seeders': torrent.get('seeds'), 'peers': torrent.get('peers'),
                'size_bytes': torrent.get('size_bytes', 0), 'adapter': 'yts',
            }, height))
    return results


def search_all(query, height=1080):
    results, errors = {}, []
    configured = indexer_config()
    providers = []
    if os.environ.get('NORBITS_YTS_ENABLED') == '1':
        providers.append(('yts', lambda: yts_search(query, height)))
    for name, variable in (
        ('torznab', 'NORBITS_TORZNAB_URL'),
        ('piratebay', 'NORBITS_PIRATEBAY_TORZNAB_URL'),
    ):
        endpoint = os.environ.get(variable)
        if name == 'torznab' and not endpoint:
            endpoint = configured.get('url')
        if endpoint:
            key = os.environ.get('NORBITS_TORZNAB_KEY', configured.get('api_key', ''))
            providers.append((name, lambda endpoint=endpoint, key=key: search(endpoint, key, query, height)))
    if not providers:
        raise ValueError('Configure a Torznab endpoint or enable the YTS adapter.')
    for name, fetch in providers:
        try:
            for item in fetch():
                item = {**item, 'adapter': name}
                key = next((value.casefold() for field, value in
                            parse_qsl(
                                urlsplit(item['magnet']).query) if field == 'xt'), item['magnet'])
                if key not in results or item['rank'] > results[key]['rank']:
                    results[key] = item
        except Exception:
            errors.append(f'{name} is unavailable. Check its endpoint and credentials.')
    return sorted(results.values(), key=lambda item: item['rank'], reverse=True), errors


def play_title(title, height=1080):
    releases, errors = search_all(title, height)
    if not releases:
        raise RuntimeError('No matching releases. ' + ' '.join(errors))
    eligible = [item for item in releases if item['seeders'] > 0 and not item['poor_source']]
    if not eligible:
        raise RuntimeError('No seeded release with a suitable source was found.')
    selected = eligible[0]
    from norbits_magnet import stream
    print('Playing ' + selected['title'], flush=True)
    stream(selected['magnet'], auto_select=True)
    return selected
