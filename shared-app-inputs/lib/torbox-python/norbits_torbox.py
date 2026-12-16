"""TorBox API operations recovered from the pre-beta Norbits provider."""
import http.client
import json
import re
import ssl
import time
import uuid
from email.utils import parsedate_to_datetime
from functools import lru_cache
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPSHandler, ProxyHandler, Request, build_opener

BASE = 'https://api.torbox.app/v1/api/'
MAX_RESPONSE = 4 * 1024 * 1024
LIBRARY_GROUPS = ('torrents', 'usenet', 'webdl')
REQUEST_LINKS = {f'{group}/requestdl' for group in LIBRARY_GROUPS}
READS = {'user/me', 'downloads/search', *REQUEST_LINKS, *(f'{group}/{route}' for group in LIBRARY_GROUPS for route in ('mylist', 'myitem'))}
REDIRECTS = {302, 303, 307, 308}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class TorBoxConnection(http.client.HTTPSConnection):
    def __init__(self, host, *, response_timeout, **options):
        super().__init__(host, **options)
        self.response_timeout = response_timeout

    def connect(self):
        super().connect()
        self.sock.settimeout(self.response_timeout)


class TorBoxHttps(HTTPSHandler):
    def __init__(self, response_timeout):
        super().__init__(context=tls_context())
        self.response_timeout = response_timeout

    def https_open(self, request):
        def connection(host, **options):
            return TorBoxConnection(host, response_timeout=self.response_timeout, **options)

        return self.do_open(connection, request, context=self._context)


@lru_cache(maxsize=1)
def tls_context():
    return ssl.create_default_context()


def retry_after_ms(value):
    if not value:
        return None
    try:
        delay = int(value) if value.isascii() and value.isdecimal() else parsedate_to_datetime(value).timestamp() - time.time()
        return max(0, min(86_400_000, int(delay * 1000)))
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def api(token, endpoint, *, query=None, body=None, content_type=None, connect_timeout=7, response_timeout=7):
    """Use the historical bearer/JSON transport with bounded, status-aware replies."""
    headers = {'Accept': 'application/json', 'User-Agent': 'OrbitMedia/1.0', 'Accept-Encoding': 'identity'}
    if endpoint not in REQUEST_LINKS:
        headers['Authorization'] = 'Bearer ' + token
    if content_type:
        headers['Content-Type'] = content_type
    url = BASE + endpoint + (('?' + urlencode(query)) if query else '')
    opener = build_opener(ProxyHandler({}), TorBoxHttps(response_timeout), NoRedirect())
    try:
        response = opener.open(Request(url, data=body, headers=headers), timeout=connect_timeout)
    except HTTPError as error:
        response = error
    with response:
        status = response.getcode()
        reply = {'status': status}
        if status in REDIRECTS and endpoint in REQUEST_LINKS:
            reply['location'] = response.headers.get('Location', '')[:16_384]
        elif 200 <= status < 300:
            raw = response.read(MAX_RESPONSE + 1)
            if len(raw) > MAX_RESPONSE:
                raise ValueError('TorBox response too large')
            payload = json.loads(raw)
            if not isinstance(payload, dict) or not isinstance(payload.get('success'), bool):
                raise ValueError('Invalid TorBox response')
            reply['payload'] = payload
        elif status in (429, 503):
            reply['retryAfterMs'] = retry_after_ms(response.headers.get('Retry-After'))
        return reply


def cached_hashes(data):
    if isinstance(data, dict):
        return {str(key).lower() for key, value in data.items()
                if value and (not isinstance(value, dict) or value.get('cached', True))}
    if isinstance(data, list):
        return {str(value.get('hash', '')).lower()
                for value in data if isinstance(value, dict) and value.get('cached', True)}
    raise ValueError('Invalid TorBox cache response')


def multipart(values):
    boundary = 'orbit' + uuid.uuid4().hex
    body = b''
    for key, value in values.items():
        body += ('--' + boundary + '\r\nContent-Disposition: form-data; name="' + key +
                 '"\r\n\r\n' + str(value) + '\r\n').encode()
    body += ('--' + boundary + '--\r\n').encode()
    return body, 'multipart/form-data; boundary=' + boundary


def request(token, endpoint, query, *, hashes=None, magnet=None, cached_only=False, **timeouts):
    """Expose only the official operations used by the Android provider."""
    body, kind = None, None
    if endpoint == 'torrents/checkcached':
        hashes = list(dict.fromkeys(hashes or []))
        if not hashes or len(hashes) > 100 or not all(re.fullmatch(r'[a-f0-9]{40}', value) for value in hashes):
            raise ValueError('Invalid cache references')
        query = {'format': 'list'}
        body, kind = json.dumps({'hashes': hashes}).encode(), 'application/json'
    elif endpoint == 'torrents/createtorrent':
        if not isinstance(magnet, str) or not re.fullmatch(r'magnet:\?xt=urn:btih:[a-f0-9]{40}', magnet):
            raise ValueError('Invalid torrent reference')
        fields = {'magnet': magnet, 'allow_zip': 'false', 'seed': '3'}
        if cached_only:
            fields['add_only_if_cached'] = 'true'
        body, kind = multipart(fields)
    elif endpoint not in READS:
        raise ValueError('Unknown TorBox operation')
    elif endpoint in REQUEST_LINKS:
        query = {**query, 'token': token, 'redirect': 'false'}
    reply = api(token, endpoint, query=query, body=body, content_type=kind, **timeouts)
    payload = reply.get('payload')
    if endpoint == 'torrents/checkcached' and payload and payload['success']:
        payload['data'] = sorted(cached_hashes(payload.get('data')) & set(hashes))
    return reply
