"""Shared wire contract for optional playback services."""

import json
import math
import re
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlencode, urlsplit


class Unavailable(Exception):
    def __init__(self, status, retry_after=None):
        self.status = status
        self.retry_after = retry_after


def positive(value):
    return value if type(value) is int and value > 0 else None


def milliseconds(seconds):
    if type(seconds) not in (float, int) or not math.isfinite(seconds) or not 0 <= seconds <= 86400:
        return None
    return round(seconds * 1000)


@dataclass(frozen=True)
class PlaybackContext:
    session: str
    file: str
    imdb: str | None
    tmdb: int | None
    season: int | None
    episode: int | None
    release: str
    runtime: int | None
    seekable: bool

    @classmethod
    def parse(cls, value):
        session = value.get("session", "")
        file = value.get("file", "")
        if not re.fullmatch(r"[A-Za-z0-9-]{8,80}", session) or not re.fullmatch(r"[a-f0-9]{64}", file):
            raise Unavailable("media_identity")
        imdb = value.get("imdb", "")
        imdb = imdb if isinstance(imdb, str) and re.fullmatch(r"tt[0-9]{7,12}", imdb) else None
        season = value.get("season")
        episode = value.get("episode")
        if season is not None or episode is not None:
            if type(season) is not int or season < 0 or not positive(episode):
                raise Unavailable("media_identity")
        release = value.get("release", "")
        return cls(session, file, imdb, positive(value.get("tmdb")), season, episode,
                   release[:250] if isinstance(release, str) else "", positive(value.get("runtime")),
                   value.get("seekable") is True)

    @property
    def series(self):
        return self.episode is not None


def on_hosts(url, hosts):
    parsed = urlsplit(url)
    return (parsed.scheme == "https" and parsed.port in (None, 443) and not parsed.username
            and not parsed.password and parsed.hostname in hosts)


class Redirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 3

    def __init__(self, hosts, origin):
        self.hosts = hosts
        self.origin = origin

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not on_hosts(newurl, self.hosts) or self.origin and urlsplit(newurl).hostname != self.origin:
            raise Unavailable("unavailable")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, hosts, headers, payload=None, limit=1024 * 1024, same_origin=True):
    if not on_hosts(url, hosts):
        raise Unavailable("unavailable")
    origin = urlsplit(url).hostname if same_origin else None
    try:
        request = urllib.request.Request(url, headers=headers, data=payload)
        with urllib.request.build_opener(Redirects(hosts, origin)).open(request, timeout=9) as response:
            content = response.read(limit + 1)
            if len(content) > limit:
                raise Unavailable("invalid_file" if not same_origin else "unavailable")
            return response.status, content
    except urllib.error.HTTPError as error:
        with error:
            retry = error.headers.get("Retry-After", "")
            retry = min(86400, int(retry)) if retry.isdecimal() and len(retry) <= 6 else None
            # The caller interprets endpoint-specific errors. Response bodies stay in this process.
            return error.code, error.read(min(limit, 8192)), retry
    except (OSError, ValueError, urllib.error.URLError):
        raise Unavailable("unavailable") from None


def api_json(host, path, headers, params=None, payload=None):
    query = "?" + urlencode(sorted(params.items()), doseq=True) if params else ""
    request = json.dumps(payload).encode() if payload is not None else None
    response = fetch("https://" + host + path + query, {host}, headers, request)
    try:
        value = json.loads(response[1])
    except (ValueError, UnicodeError):
        value = {}
    return response[0], value if isinstance(value, dict) else {}, response[2] if len(response) == 3 else None
