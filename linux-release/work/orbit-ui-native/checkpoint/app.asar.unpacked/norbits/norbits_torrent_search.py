#!/usr/bin/env python3
"""Search a configured Torznab indexer and rank magnet releases."""
import argparse
import json
import os
import re
import sys
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen as public_open
from xml.etree import ElementTree
from pathlib import Path

from norbits_torbox import urlopen as authenticated_open

# The connector injects its own no-proxy, no-redirect opener here.
urlopen = None


def indexer_config():
    path = Path.home() / ".config/norbits/indexer.json"
    return json.loads(path.read_text()) if path.exists() else {}


MAX_RESPONSE = 8 * 1024 * 1024


def positive_integer(value):
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return 0


def rank_release(item, preferred_height=1080):
    title = item['title']
    height = re.search(r'(?<!\d)(2160|1440|1080|720|480|360)[pi]?\b', title, re.I)
    resolution = int(height[1]) if height else 0
    if not resolution and re.search(r'\b4k\b', title, re.I):
        resolution = 2160
    poor_source = bool(re.search(r'\b(?:cam|hdcam|telesync|hdts|telecine)\b', title, re.I))
    source = 'unknown'
    for label, pattern in (
        ('BluRay', r'blu[ .-]?ray|bdrip|brrip'),
        ('WEB', r'web[ .-]?(?:dl|rip)|webrip'),
        ('HDTV', r'hdtv'),
    ):
        if re.search(pattern, title, re.I):
            source = label
            break
    quality = 0 if poor_source else {'BluRay': 3, 'WEB': 2, 'HDTV': 1, 'unknown': 0}[source]
    seeds = positive_integer(item.get('seeders'))
    # Availability is an indexer estimate. Transfer speed is measured at playback.
    availability = min(seeds, 100)
    distance = abs(resolution - preferred_height) if resolution else 10000
    score = (int(seeds > 0), int(not poor_source), int(resolution == preferred_height),
             -distance, quality, availability)
    return {**item, 'resolution': resolution or None, 'source': source,
            'seeders': seeds, 'peers': positive_integer(item.get('peers')),
            'poor_source': poor_source, 'rank': list(score)}


def search(endpoint, api_key, query, preferred_height=1080, *, title_query=None):
    parsed = urlsplit(endpoint)
    if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError('Configure an HTTP or HTTPS Torznab endpoint without embedded credentials.')
    if parsed.scheme == 'http' and parsed.hostname not in {'localhost', '127.0.0.1', '::1'}:
        raise ValueError('Use HTTPS for a remote indexer.')
    params = dict(parse_qsl(parsed.query))
    params.update(t='search', q=query, apikey=api_key)
    url = urlunsplit(parsed._replace(query=urlencode(params), fragment=''))
    request = Request(url, headers={'User-Agent': 'NorbitsAutoStream/1.0'})
    open_request = urlopen or (authenticated_open if api_key else public_open)
    with open_request(request, timeout=45) as response:
        raw = response.read(MAX_RESPONSE + 1)
    if len(raw) > MAX_RESPONSE:
        raise ValueError('Indexer response exceeds 8 MiB.')
    if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ValueError('Unsupported indexer XML declarations.')
    root = ElementTree.fromstring(raw)
    if root.tag == 'error':
        raise ValueError('Indexer rejected the search. Check its configuration and API key.')
    results = {}
    words = re.findall(r'\w+', (title_query if title_query is not None else query).casefold())
    for node in root.findall('./channel/item'):
        title = node.findtext('title', '').strip()
        if not title or not all(word in title.casefold() for word in words):
            continue
        attrs = {child.get('name'): child.get('value') for child in node
                 if child.tag.rsplit('}', 1)[-1] == 'attr'}
        candidates = [attrs.get('magneturl'), node.findtext('link')]
        candidates.extend(child.get('url') for child in node.findall('enclosure'))
        magnet = next((value for value in candidates if value and value.startswith('magnet:?')), None)
        if not magnet:
            continue
        topics = dict(parse_qsl(urlsplit(magnet).query))
        info_hash = topics.get('xt', '').casefold()
        if not info_hash.startswith(('urn:btih:', 'urn:btmh:')):
            continue
        item = rank_release({
            'title': title, 'magnet': magnet,
            'size_bytes': positive_integer(node.findtext('size') or attrs.get('size')),
            'seeders': attrs.get('seeders'), 'peers': attrs.get('peers'),
        }, preferred_height)
        previous = results.get(info_hash)
        if previous is None or item['rank'] > previous['rank']:
            results[info_hash] = item
    return sorted(results.values(), key=lambda item: item['rank'], reverse=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('query')
    parser.add_argument('--indexer', default=os.environ.get('NORBITS_TORZNAB_URL', indexer_config().get('url')))
    parser.add_argument('--height', type=int, choices=(720, 1080, 1440, 2160), default=1080)
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--play', action='store_true', help='Select a result and start magnet playback')
    args = parser.parse_args()
    if not args.indexer:
        parser.error('Set NORBITS_TORZNAB_URL or use --indexer with your Torznab endpoint.')
    key = os.environ.get('NORBITS_TORZNAB_KEY', indexer_config().get('api_key', ''))
    try:
        results = search(args.indexer, key, args.query, args.height)
        if args.json:
            print(json.dumps(results, indent=2))
        else:
            for index, item in enumerate(results, 1):
                resolution = str(item['resolution']) + 'p' if item['resolution'] else 'unknown resolution'
                print(f"{index}. {item['title']} | {resolution} | {item['source']} | "
                      f"{item['seeders']} seeds | {item['peers']} peers")
            if not results:
                print('No matching magnet results.')
        if args.play and results:
            eligible = [item for item in results if item['seeders'] > 0 and not item['poor_source']]
            if not eligible:
                raise ValueError('No seeded release with a suitable source was found.')
            from norbits_magnet import stream
            stream(eligible[0]['magnet'], auto_select=True)
    except KeyboardInterrupt:
        pass
    except Exception:
        # Network exception strings can contain the indexer API key.
        print('Search or playback failed. Check indexer connectivity, configuration, and playback dependencies.',
              file=sys.stderr)
        raise SystemExit(1)


if __name__ == '__main__':
    main()
