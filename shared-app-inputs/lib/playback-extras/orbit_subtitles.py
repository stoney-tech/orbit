"""OpenSubtitles REST and bounded local subtitle files, shared by Android and Linux."""

import hashlib
import os
import re
import stat
import struct
import tempfile
import unicodedata
from pathlib import Path

from orbit_playback_context import PlaybackContext, Unavailable, api_json, fetch, positive


API = "api.opensubtitles.com"
API_HOSTS = {API, "vip-api.opensubtitles.com"}
FILE_HOSTS = API_HOSTS | {"www.opensubtitles.com", "opensubtitles.com", "dl.opensubtitles.com",
                          "dl.opensubtitles.org", "www.opensubtitles.org"}
FORMATS = {"srt", "vtt", "ass", "ssa"}
MAX_BYTES = 1024 * 1024
LANGUAGE = re.compile(r"[a-z]{2,3}(?:-[a-z0-9]{2,8})?")


def sample_hash(path):
    if not path:
        return None
    try:
        info = os.stat(path)
        if not stat.S_ISREG(info.st_mode) or info.st_size < 131072:
            return None
        with open(path, "rb") as movie:
            head = movie.read(65536)
            movie.seek(-65536, os.SEEK_END)
            end = movie.read(65536)
        return f"{(info.st_size + sum(struct.unpack('<8192Q', head)) + sum(struct.unpack('<8192Q', end))) & ((1 << 64) - 1):016x}"
    except (OSError, struct.error):
        return None


def language_order(value):
    if not isinstance(value, list):
        return []
    return list(dict.fromkeys(v.lower() for v in value[:12] if isinstance(v, str) and LANGUAGE.fullmatch(v.lower())))


def allowance(value):
    fields = {}
    for source, target in (("remaining", "remaining"), ("remaining_downloads", "remaining"),
                           ("allowed_downloads", "limit"), ("reset_time_utc", "reset")):
        item = value.get(source)
        if type(item) is int and item >= 0:
            fields[target] = item
        elif source == "reset_time_utc" and isinstance(item, str) and re.fullmatch(r"[\dTZ+: .-]{8,50}", item):
            fields[target] = item
    return fields


class OpenSubtitles:
    def __init__(self, config, version):
        key = config.get("key", "")
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9._-]{8,128}", key):
            raise Unavailable("configuration")
        host = config.get("host", API)
        self.host = host if host in API_HOSTS else API
        self.headers = {"Api-Key": key, "User-Agent": "Orbit v" + version,
                        "Accept": "application/json", "Content-Type": "application/json"}
        token = config.get("token", "")
        if isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9._~+/-]{12,2048}={0,2}", token):
            self.headers["Authorization"] = "Bearer " + token

    def call(self, path, params=None, payload=None):
        code, value, retry = api_json(self.host, "/api/v1" + path, self.headers, params, payload)
        if code == 429:
            raise Unavailable("rate_limited", retry)
        if path == "/download" and (code == 406 or value.get("remaining") == 0 and code >= 400):
            return {"status": "allowance", "allowance": allowance(value)}
        if code == 401 and (path == "/login" or "Authorization" in self.headers) or path == "/login" and code == 403:
            raise Unavailable("sign_in")
        if code in (401, 403):
            raise Unavailable("configuration")
        if code not in (200, 201):
            raise Unavailable("unavailable")
        return value

    def login(self, name, password):
        value = self.call("/login", payload={"username": name, "password": password})
        host, token = value.get("base_url"), value.get("token")
        if host not in API_HOSTS or not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9._~+/-]{12,2048}={0,2}", token):
            raise Unavailable("unavailable")
        return {"status": "ready", "host": host, "token": token, "allowance": allowance(value.get("user", {}))}

    def test(self):
        if "Authorization" in self.headers:
            reply = self.call("/infos/user")
            data = reply.get("data")
            if not isinstance(data, dict):
                raise Unavailable("unavailable")
            return {"status": "ready", "allowance": allowance(data), "signedIn": True}
        # Anonymous reads and individual-user authentication are separate.
        value = self.call("/infos/languages")
        if not isinstance(value.get("data"), list) or not value["data"]:
            raise Unavailable("unavailable")
        return {"status": "ready", "signedIn": False}


def search_params(context, languages, fingerprint, prefs):
    key = "imdb_id" if context.imdb else "tmdb_id"
    value = int(context.imdb[2:]) if context.imdb else context.tmdb
    if not value:
        raise Unavailable("media_identity")
    params = {("parent_" if context.series else "") + key: value, "type": "episode" if context.series else "movie"}
    if context.series:
        params.update(season_number=context.season, episode_number=context.episode)
    if languages:
        params["languages"] = ",".join(sorted(languages))
    if fingerprint:
        params["moviehash"] = fingerprint
    if prefs.get("sdh") == "exclude":
        params["hearing_impaired"] = "exclude"
    if prefs.get("forced") == "only":
        params["foreign_parts_only"] = "only"
    elif prefs.get("forced") == "exclude":
        params["foreign_parts_only"] = "exclude"
    return params


def same_identity(feature, context):
    kind = str(feature.get("feature_type", "")).lower()
    if kind != ("episode" if context.series else "movie"):
        return False
    if context.series and (feature.get("season_number"), feature.get("episode_number")) != (context.season, context.episode):
        return False
    prefix = "parent_" if context.series else ""
    pairs = ((int(context.imdb[2:]) if context.imdb else None, feature.get(prefix + "imdb_id")),
             (context.tmdb, feature.get(prefix + "tmdb_id")))
    verified = [known == returned for known, returned in pairs if known and positive(returned)]
    return bool(verified) and all(verified)


def stem(name):
    name = re.split(r"[/\\]", name)[-1]
    stemmed = re.sub(r"\.(?:srt|vtt|ass|ssa|mkv|mp4|avi|webm|mov)$", "", name, flags=re.I)
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", stemmed).casefold()))


def display(name):
    clean = "".join(c for c in name if unicodedata.category(c) not in {"Cc", "Cf"})
    if "://" in clean:
        return "OpenSubtitles"
    return re.split(r"[/\\]", clean)[-1].strip()[:150] or "OpenSubtitles"


def choices(data, context, languages, fingerprint, prefs):
    selected = []
    if not isinstance(data, list):
        raise Unavailable("unavailable")
    for item in data[:100]:
        attributes = item.get("attributes", {}) if isinstance(item, dict) else {}
        if not isinstance(attributes, dict):
            continue
        lang = attributes.get("language")
        if not isinstance(lang, str) or not LANGUAGE.fullmatch(lang) or languages and lang not in languages:
            continue
        sdh = attributes.get("hearing_impaired") is True
        forced = attributes.get("foreign_parts_only") is True
        if (prefs.get("sdh") == "exclude" and sdh or prefs.get("forced") == "only" and not forced or
                prefs.get("forced") == "exclude" and forced):
            continue
        feature = attributes.get("feature_details")
        if not isinstance(feature, dict) or not same_identity(feature, context):
            continue
        files = attributes.get("files")
        if not isinstance(files, list) or len(files) != 1 or not isinstance(files[0], dict):
            continue
        file = files[0]
        number, name = positive(file.get("file_id")), file.get("file_name")
        if not number or not isinstance(name, str):
            continue
        release = attributes.get("release")
        match = "episode" if context.series else "title"
        if fingerprint and attributes.get("moviehash_match") is True:
            match = "hash"
        elif context.release and stem(context.release) in (stem(name), stem(release) if isinstance(release, str) else ""):
            match = "release"
        selected.append({"id": number, "language": lang, "label": display(release if isinstance(release, str) else name),
                         "match": match, "sdh": sdh, "forced": forced})
    selected.sort(key=lambda row: (languages.index(row["language"]) if row["language"] in languages else len(languages),
                                  row["match"] != "hash", row["match"] != "release",
                                  prefs.get("sdh") == "prefer" and not row["sdh"],
                                  prefs.get("forced") == "prefer" and not row["forced"]))
    distinct = {}
    for row in selected:
        distinct.setdefault(row["id"], row)
    return list(distinct.values())[:24]


def subtitle_content(raw, suffix):
    if len(raw) > MAX_BYTES:
        raise Unavailable("invalid_file")
    try:
        encoding = "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
        text = raw.decode(encoding).replace("\r\n", "\n").replace("\r", "\n")
    except UnicodeError:
        raise Unavailable("invalid_file") from None
    if any(ord(c) < 32 and c not in "\n\t" for c in text):
        raise Unavailable("invalid_file")
    if suffix == "vtt" and re.match(r"^WEBVTT(?:[ \t].*)?\n", text) and re.search(r"(?m)^\d{2}(?::\d{2})?:\d{2}\.\d{3} +--> ", text):
        return text.encode()
    if suffix == "srt" and re.search(r"(?m)^\d{1,3}:\d{2}:\d{2}[,.]\d{3} +--> +\d{1,3}:\d{2}:\d{2}[,.]\d{3}", text):
        return text.encode()
    if suffix in ("ass", "ssa") and re.search(r"(?im)^\[Script Info\]", text) and re.search(r"(?im)^\[Events\]", text) and re.search(r"(?im)^Dialogue:", text):
        return text.encode()
    raise Unavailable("invalid_file")


def cache_entries(folder, file):
    pattern = re.compile(re.escape(file) + r"\.(os|local)\.([a-f0-9]{1,64})\.([a-z0-9-]{2,12})\.(srt|vtt|ass|ssa)")
    if not folder.is_dir():
        return []
    return [(path, pattern.fullmatch(path.name)) for path in folder.iterdir()
            if pattern.fullmatch(path.name) and not path.is_symlink() and path.is_file()]


def store(folder, file, provider, number, language, suffix, raw):
    canonical = subtitle_content(raw, suffix)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Local private cache. Never store the API's transient URL, or its filename as a filesystem path.
    target = folder / f"{file}.{provider}.{number}.{language}.{suffix}"
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as output:
        output.write(canonical)
    os.replace(output.name, target)
    recent = sorted((p for p in folder.iterdir() if p.suffix[1:] in FORMATS and p.is_file()), key=lambda p: p.stat().st_mtime)
    for old in recent[:-64]:
        old.unlink(missing_ok=True)
    return str(target)


def execute(operation, request):
    if operation in ("subtitle-login", "subtitle-test"):
        api = OpenSubtitles(request.get("config", {}), request["version"])
        if operation == "subtitle-login":
            return api.login(request.get("username", ""), request.get("password", ""))
        return api.test()
    context = PlaybackContext.parse(request["context"])
    folder = Path(request["cache"])
    if operation == "subtitle-cache":
        return {"status": "ready", "files": [{"path": str(p), "language": m[3], "provider": m[1]}
                                               for p, m in cache_entries(folder, context.file)]}
    if operation == "subtitle-import":
        suffix = str(request.get("format", "")).lower()
        with open(request["input"], "rb") as local:
            raw = local.read(MAX_BYTES + 1)
        number = hashlib.sha256(raw).hexdigest()[:24]
        return {"status": "ready", "path": store(folder, context.file, "local", number, "und", suffix, raw)}
    if operation == "subtitle-search":
        api = OpenSubtitles(request.get("config", {}), request["version"])
        prefs = request.get("preferences", {})
        langs = language_order(prefs.get("languages", []))
        fingerprint = sample_hash(request.get("localVideo"))
        reply = api.call("/subtitles", search_params(context, langs, fingerprint, prefs))
        return {"status": "ready", "choices": choices(reply.get("data"), context, langs, fingerprint, prefs)}
    if operation == "subtitle-download":
        number, language = positive(request.get("id")), request.get("language", "")
        if not number or not isinstance(language, str) or not LANGUAGE.fullmatch(language):
            raise Unavailable("invalid_file")
        for cached, match in cache_entries(folder, context.file):
            if match.groups()[:3] == ("os", str(number), language):
                return {"status": "ready", "path": str(cached), "cached": True}
        api = OpenSubtitles(request.get("config", {}), request["version"])
        response = api.call("/download", payload={"file_id": number})
        if response.get("status") == "allowance":
            return response
        name, url = response.get("file_name"), response.get("link")
        if not isinstance(name, str) or not isinstance(url, str):
            raise Unavailable("unavailable")
        suffix = name.rsplit(".", 1)[-1].lower()
        if suffix not in FORMATS:
            raise Unavailable("invalid_file")
        quota = allowance(response)
        result = fetch(url, FILE_HOSTS, {"User-Agent": api.headers["User-Agent"]}, limit=MAX_BYTES, same_origin=False)
        if result[0] != 200:
            return {"status": "link_expired" if result[0] in (401, 403, 404, 410) else "unavailable", "allowance": quota}
        return {"status": "ready", "path": store(folder, context.file, "os", number, language, suffix, result[1]),
                "allowance": quota}
    raise Unavailable("unavailable")
