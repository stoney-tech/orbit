"""TorBox Voyager IMDb search. Failure falls through without creating downloads.

API: https://search-api.torbox.app/openapi.json
Uses the existing TorBox credential in an Authorization header only.
"""
import json
import re
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request
from norbits_torbox import urlopen
from norbits_torrent_search import rank_release

BASE = 'https://search-api.torbox.app'


def search(token, request):
    imdb = str(request.get('imdbId') or '')
    if not re.fullmatch(r'tt\d{7,12}', imdb):
        return []
    params = {'metadata': 'false', 'check_cache': 'false', 'check_owned': 'false'}
    if request.get('episode'):
        params.update(season=int(request.get('season') or 0), episode=int(request['episode']))
    url = BASE + '/torrents/' + imdb + '?' + urlencode(params)
    req = Request(url, headers={'Authorization': 'Bearer ' + token,
                               'Accept': 'application/json', 'User-Agent': 'OrbitMedia/1.0'})
    try:
        with urlopen(req, timeout=4) as response:
            raw = response.read(4 * 1024 * 1024 + 1)
        if len(raw) > 4 * 1024 * 1024:
            raise ValueError('TorBox search response was too large.')
        result = json.loads(raw)
    except HTTPError as error:
        error.close()
        if error.code in (404, 418):
            return []
        raise RuntimeError('TorBox search is unavailable; trying the next source.') from None
    except (OSError, ValueError):
        raise RuntimeError('TorBox search is unavailable; trying the next source.') from None
    if not isinstance(result, dict) or result.get('success') is False:
        raise RuntimeError('TorBox search is unavailable; trying the next source.')
    data = result.get('data') or {}
    values = data.get('torrents') if isinstance(data, dict) else None
    if values is None:
        return []
    if not isinstance(values, list):
        raise RuntimeError('TorBox search returned an invalid response.')
    found = {}
    for entry in values[:100]:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get('raw_title') or entry.get('name') or '')[:500]
        info_hash = str(entry.get('hash') or '').lower()
        if not name or not re.fullmatch(r'[a-f0-9]{40}', info_hash):
            continue
        key = 'urn:btih:' + info_hash
        found.setdefault(key, rank_release({'title': name, 'magnet': 'magnet:?' + urlencode({'xt': key}),
                                            'size_bytes': entry.get('size') or 0,
                                            'seeders': entry.get('seeders'), 'peers': 0}))
    return list(found.values())
