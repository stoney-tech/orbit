"""Read one JSON AutoStream request on stdin and print the next match on stdout."""

import argparse
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import URLError
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_FEEDS = 12
MAX_URL = 8192
MAX_FEED_BYTES = 2 * 1024 * 1024
MAX_REQUEST_BYTES = MAX_FEEDS * MAX_URL * 3 + 4096
FEED_TIMEOUT = 10
IMDB_ID = re.compile(r"tt[0-9]{7,12}")
LOOKUP_ERRORS = (OSError, HTTPException, URLError, ValueError, RecursionError)
# FMHY free-with-ads providers with documented Wikidata identifier routes.
# These are provider pages, never direct video or a claim of regional availability.
PROVIDER_ROUTES = (
    ("P7760", "movy", r"[0-9]+", "https://www.movy.sx/"),
    ("P7761", "Tubi", r"[0-9]+", "https://tubitv.com/series/{}"),
    ("P11460", "Plex", r"[0-9a-fA-F]{24}", "https://app.plex.tv/desktop/#!/provider/tv.plex.provider.metadata/details?key=/library/metadata/{}"),
    ("P14462", "Prime Video", r"(?:[A-Z0-9]{10}|amzn1\.dv\.gti\.[0-9a-fA-F-]{36})", "https://www.primevideo.com/detail/{}"),
    ("P5680", "Hoopla", r"[0-9]+", "https://www.hoopladigital.com/title/{}"),
    ("P7651", "Hoopla", r"[1-9][0-9]{9}", "https://www.hoopladigital.com/series/wd/{}"),
    ("P7985", "Kanopy", r"[A-Za-z0-9][A-Za-z0-9_-]{0,180}", "https://www.kanopy.com/product/{}"),
    ("P7334", "Fandango at Home", r"[0-9]+", "https://athome.fandango.com/content/browse/details/wd/{}"),
    ("P827", "BBC", r"[a-z0-9]{8}", "https://www.bbc.co.uk/programmes/{}"),
)


class SiteRedirects(HTTPRedirectHandler):
    max_redirections = 4

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not same_origin(newurl, https_address(req.full_url)):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def https_address(value):
    if (
        not isinstance(value, str)
        or len(value) > MAX_URL
        or any(char.isspace() or ord(char) < 32 for char in value)
    ):
        raise ValueError("Invalid HTTPS address")
    address = urlsplit(value)
    if address.scheme != "https" or not address.hostname or address.username is not None:
        raise ValueError("Use an HTTPS address without embedded credentials")
    _ = address.port
    return address


def read_document(url, opener, deadline, accept):
    request = Request(url, headers={"Accept": accept, "User-Agent": "OrbitMedia/1.5 (personal Linux media catalog)"})
    data = bytearray()
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("Site timed out")
    with opener.open(request, timeout=remaining) as response:
        while len(data) <= MAX_FEED_BYTES:
            if time.monotonic() > deadline:
                raise TimeoutError("Site timed out")
            chunk = response.read1(min(65536, MAX_FEED_BYTES + 1 - len(data)))
            if not chunk:
                break
            data.extend(chunk)
    if len(data) > MAX_FEED_BYTES:
        raise ValueError("Site response exceeds 2 MB")
    return data


def read_feed(url, opener, deadline):
    parsed = json.loads(read_document(url, opener, deadline, "application/json"))
    items = parsed.get("items") if isinstance(parsed, dict) else parsed
    if not isinstance(items, list) or len(items) > 10000:
        raise ValueError("Expected a JSON feed with an items array")
    return items


class WatchPage(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.forms = []
        self.form = None
        self.links = []
        self.media = []
        self.properties = {}
        self.video_depth = 0
        self.json_ld = []
        self.script = None

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "form" and (attrs.get("method") or "get").lower() == "get":
            self.form = [attrs.get("action") or "", "", []]
        if tag == "input" and self.form:
            name = attrs.get("name") or ""
            if not self.form[1] and (name.lower() in {"q", "s", "query", "search", "keyword", "keywords", "term"} or attrs.get("type") == "search"):
                self.form[1] = name
            elif name and attrs.get("type") == "hidden" and len(self.form[2]) < 12:
                self.form[2].append((name, attrs.get("value") or ""))
        if tag == "a" and attrs.get("href") and len(self.links) < 100:
            self.links.append(attrs["href"])
        if tag == "script" and (attrs.get("type") or "").lower() == "application/ld+json":
            self.script = ""
        if tag == "video":
            self.video_depth += 1
        if (tag == "video" or tag == "source" and self.video_depth) and attrs.get("src"):
            if len(self.media) < 20:
                self.media.append(attrs["src"])
        if tag == "meta":
            key = (attrs.get("property") or attrs.get("name") or "").lower()
            if key in {"imdb:id", "imdb:season", "imdb:episode"}:
                self.properties[key] = (attrs.get("content") or "").strip().lower()

    def handle_data(self, data):
        if self.script is not None and len(self.script) + len(data) <= 262144:
            self.script += data

    def handle_endtag(self, tag):
        if tag == "script" and self.script is not None:
            if len(self.json_ld) < 20:
                try:
                    self.json_ld.append(json.loads(self.script))
                except (ValueError, RecursionError):
                    pass
            self.script = None
        if tag == "form" and self.form:
            if self.form[1]:
                self.forms.append(self.form)
            self.form = None
        if tag == "video":
            self.video_depth = max(0, self.video_depth - 1)


def public_watch_page(url, opener, deadline):
    parser = WatchPage()
    parser.feed(read_document(url, opener, deadline, "text/html").decode("utf-8", errors="replace"))
    return parser


def same_origin(url, origin):
    try:
        target = https_address(url)
        return (target.hostname, target.port or 443) == (origin.hostname, origin.port or 443)
    except ValueError:
        return False


def references_imdb(node, imdb_id):
    if not isinstance(node, dict):
        return False
    values = []
    for key in ("sameAs", "identifier", "url", "@id"):
        raw = node.get(key)
        values.extend(raw[:30] if isinstance(raw, list) else [raw])
    for value in values:
        if isinstance(value, dict) and str(value.get("propertyID")).lower() == "imdb":
            if value.get("value") == imdb_id:
                return True
        if not isinstance(value, str):
            continue
        if value == imdb_id:
            return True
        try:
            address = https_address(value)
            if address.hostname in {"imdb.com", "www.imdb.com", "m.imdb.com"} and address.path.rstrip("/") == "/title/" + imdb_id:
                return True
        except ValueError:
            continue
    return False


def schema_nodes(page):
    queue = list(page.json_ld)
    for _ in range(200):
        if not queue:
            return
        node = queue.pop()
        if isinstance(node, list):
            queue.extend(node[:40])
        elif isinstance(node, dict):
            for key in ("@graph", "mainEntity", "video", "subjectOf"):
                if key in node:
                    queue.append(node[key])
            yield node


def match_watch_page(page, url, imdb_id, season, episode, list_links):
    page_matches = page.properties.get("imdb:id") == imdb_id
    if episode:
        page_matches = page_matches and (page.properties.get("imdb:season"), page.properties.get("imdb:episode")) == (str(season), str(episode))
    media = []
    page_reference = page_matches
    for node in schema_nodes(page):
        types = node.get("@type", [])
        if isinstance(types, str):
            types = [types]
        if not isinstance(types, list):
            continue
        types = {value.rsplit("/", 1)[-1] for value in types if isinstance(value, str)}
        if episode:
            part_of_season = node.get("partOfSeason")
            if not isinstance(part_of_season, dict):
                continue
            series = node.get("partOfSeries") or part_of_season.get("partOfSeries")
            if not references_imdb(series, imdb_id):
                continue
            if (str(part_of_season.get("seasonNumber")), str(node.get("episodeNumber"))) != (str(season), str(episode)):
                continue
        elif not references_imdb(node, imdb_id):
            continue
        if "VideoObject" in types and isinstance(node.get("contentUrl"), str):
            media.append(node["contentUrl"])
        if types & ({"TVEpisode"} if episode else {"Movie", "TVSeries", "TVSeason"}):
            page_reference = True
    # Generic embedded video can be a trailer. Only use it if the page
    # explicitly marks the IMDb identity, or the video identifies itself.
    if page_matches:
        media.extend(page.media)
    for raw in media:
        candidate = urljoin(url, raw)
        kind = media_kind(candidate)
        if kind:
            return {"kind": kind, "url": candidate, "page": url}
    if list_links and page_reference:
        return {"kind": "provider", "url": url}
    return None


def media_kind(url):
    try:
        suffix = https_address(url).path.lower()
    except ValueError:
        return None
    if suffix.endswith(".m3u8"):
        return "hls"
    if suffix.endswith((".mp4", ".m4v", ".webm", ".ogv")):
        return "video"
    return None


def search_website(url, imdb_id, season, episode, opener, deadline, query, list_links):
    origin = https_address(url)
    page = public_watch_page(url, opener, deadline)
    direct = match_watch_page(page, url, imdb_id, season, episode, list_links)
    if direct:
        return direct
    visited = {url}
    for action, parameter, hidden in page.forms[:3]:
        endpoint = urljoin(url, action)
        if not same_origin(endpoint, origin):
            continue
        parts = urlsplit(endpoint)
        fields = [(key, value) for key, value in parse_qsl(parts.query) + hidden if key != parameter]
        for term in dict.fromkeys((imdb_id, query)):
            if time.monotonic() >= deadline:
                return None
            results_url = urlunsplit(parts._replace(query=urlencode([*fields, (parameter, term)]), fragment=""))
            try:
                results = public_watch_page(results_url, opener, deadline)
            except LOOKUP_ERRORS:
                continue
            direct = match_watch_page(results, results_url, imdb_id, season, episode, list_links)
            if direct:
                return direct
            candidates = []
            for raw in results.links:
                link = urlunsplit(urlsplit(urljoin(results_url, raw))._replace(fragment=""))
                if link not in visited and link != results_url and same_origin(link, origin):
                    candidates.append(link)
            title_words = set(re.findall(r"[a-z0-9]+", query.lower()))
            def relevance(link):
                words = set(re.findall(r"[a-z0-9]+", urlsplit(link).path.lower()))
                return imdb_id in link.lower(), len(words & title_words)
            for link in sorted(dict.fromkeys(candidates), key=relevance, reverse=True)[:6]:
                visited.add(link)
                try:
                    result = public_watch_page(link, opener, deadline)
                    match = match_watch_page(result, link, imdb_id, season, episode, list_links)
                    if match:
                        return match
                except LOOKUP_ERRORS:
                    continue
    return None


def bounded_integer(value, minimum, maximum):
    return type(value) is int and minimum <= value <= maximum


def json_field(value, field):
    if not isinstance(field, str) or len(field) > 120 or not re.fullmatch(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,7}", field):
        return None
    for key in field.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value


def adapter_stream(website_url, adapter, imdb_id, season, episode, opener, deadline, list_links):
    if not isinstance(adapter, dict):
        return None
    endpoint = adapter.get("endpoint")
    fields = adapter.get("fields")
    if not isinstance(endpoint, str) or len(endpoint) > 1200 or "{imdbId}" not in endpoint or not isinstance(fields, dict):
        return None
    origin = https_address(website_url)
    url = endpoint.replace("{imdbId}", imdb_id).replace("{season}", str(season)).replace("{episode}", str(episode))
    if "{" in url or "}" in url or not same_origin(url, origin):
        return None
    data = json.loads(read_document(url, opener, deadline, "application/json"))
    items = json_field(data, adapter["items"]) if "items" in adapter else data
    if isinstance(items, dict):
        items = [items]
    if not isinstance(items, list) or len(items) > 10000:
        return None
    for item in items:
        if json_field(item, fields.get("imdbId")) != imdb_id:
            continue
        if episode:
            actual_season = json_field(item, fields.get("season"))
            actual_episode = json_field(item, fields.get("episode"))
            if str(actual_season) != str(season) or str(actual_episode) != str(episode):
                continue
        candidate = json_field(item, fields.get("url"))
        try:
            https_address(candidate)
        except ValueError:
            continue
        kind = json_field(item, fields.get("kind"))
        if kind not in (("video", "hls", "provider") if list_links else ("video", "hls")):
            kind = media_kind(candidate)
        if kind:
            match = {"site": origin.hostname, "kind": kind, "url": candidate}
            page = json_field(item, fields.get("page"))
            if page:
                try:
                    https_address(page)
                    match["page"] = page
                except ValueError:
                    pass
            return match
    return None


def official_provider_links(imdb_id, opener):
    # Wikidata joins the exact IMDb ID to provider-specific published IDs.
    root = "https://www.wikidata.org/w/api.php?"
    deadline = time.monotonic() + 7
    # The claims filter avoids finding duplicate or unrelated title entities.
    search = urlencode({"action": "query", "list": "search", "format": "json", "srnamespace": 0, "srlimit": 2,
                        "srsearch": "haswbstatement:P345=" + imdb_id})
    matches = json.loads(read_document(root + search, opener, deadline, "application/json")).get("query", {}).get("search", [])
    if len(matches) != 1 or not re.fullmatch(r"Q[0-9]+", matches[0].get("title", "")):
        return []
    entity_id = matches[0]["title"]
    query = urlencode({"action": "wbgetentities", "ids": entity_id, "props": "claims", "format": "json"})
    payload = json.loads(read_document(root + query, opener, deadline, "application/json"))
    claims = payload.get("entities", {}).get(entity_id, {}).get("claims", {})

    def claim_values(key):
        return [claim.get("mainsnak", {}).get("datavalue", {}).get("value") for claim in claims.get(key, [])
                if claim.get("rank") != "deprecated"]

    if imdb_id not in claim_values("P345"):
        return []
    links = []
    for key, name, pattern, template in PROVIDER_ROUTES:
        for value in claim_values(key):
            if isinstance(value, str) and re.fullmatch(pattern, value):
                links.append({"site": name, "kind": "provider", "url": template.format(value)})
                break
    # Roku and Pluto links are accepted only when the work has an explicit,
    # title-specific full-work URL on the provider's own domain.
    for value in claim_values("P953"):
        try:
            address = https_address(value)
        except ValueError:
            continue
        if address.port not in (None, 443):
            continue
        if address.hostname == "therokuchannel.roku.com" and re.fullmatch(r"/(?:details|watch)/[a-f0-9]{32}(?:/[a-z0-9-]+)?/?", address.path):
            links.append({"site": "The Roku Channel", "kind": "provider", "url": value})
        if address.hostname == "pluto.tv" and re.fullmatch(r"/(?:[a-z]{2}/)?on-demand/(?:movies|series)/[a-z0-9][a-z0-9-]*/?", address.path):
            links.append({"site": "Pluto TV", "kind": "provider", "url": value})
    for value in claim_values("P724")[:3]:
        if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,179}", value):
            continue
        try:
            payload = json.loads(read_document("https://archive.org/metadata/" + value, opener, deadline, "application/json"))
            metadata = payload.get("metadata", {})
        except LOOKUP_ERRORS:
            continue
        license_url = metadata.get("licenseurl", "")
        if (metadata.get("mediatype") == "movies" and metadata.get("identifier") == value
                and isinstance(license_url, str) and re.fullmatch(r"https?://creativecommons\.org/(?:publicdomain/[^/]+(?:/[0-9.]+)?|licenses/publicdomain)/?", license_url)):
            links.append({"site": "Internet Archive", "kind": "provider", "url": "https://archive.org/details/" + value})
            break
    return links


def feed_matches(feed, website, imdb_id, season, episode, opener, query, list_links):
    matches = []
    deadline = time.monotonic() + FEED_TIMEOUT
    adapter = website.get("adapter") if isinstance(website, dict) else None
    website = website.get("url") if isinstance(website, dict) else website
    try:
        site = https_address(feed).hostname
    except ValueError:
        return [], "Feed"
    if adapter:
        try:
            match = adapter_stream(website, adapter, imdb_id, season, episode, opener, deadline, list_links)
            if match:
                if not list_links:
                    return [match], None
                matches.append(match)
        except LOOKUP_ERRORS:
            pass
    failed = False
    try:
        items = read_feed(feed, opener, deadline)
    except LOOKUP_ERRORS:
        failed = True
        items = []
    for entry in items:
        if not isinstance(entry, dict) or entry.get("imdbId") != imdb_id:
            continue
        kind = entry.get("kind")
        if kind not in (("video", "hls", "provider") if list_links else ("video", "hls")):
            continue
        entry_season = entry.get("season", 0)
        entry_episode = entry.get("episode", 0)
        if (
            not bounded_integer(entry_season, 0, 500)
            or not bounded_integer(entry_episode, 0, 5000)
            or (entry_season, entry_episode) != (season, episode)
        ):
            continue
        url = entry.get("url")
        try:
            https_address(url)
        except ValueError:
            continue
        match = {"site": site, "kind": kind, "url": url}
        if not list_links:
            return [match], None
        try:
            https_address(entry.get("page"))
            match["page"] = entry["page"]
        except ValueError:
            pass
        matches.append(match)
        if len(matches) >= 25:
            break
    if not matches and isinstance(website, str) and time.monotonic() < deadline:
        try:
            name = https_address(website).hostname
            match = search_website(website, imdb_id, season, episode, opener, deadline, query, list_links)
            if match:
                matches.append({"site": name, **match})
        except LOOKUP_ERRORS:
            failed = True
    return matches, site if failed and not matches else None


def next_feed_stream(request, opener=None):
    if not isinstance(request, dict):
        raise ValueError("Expected an AutoStream request object")
    imdb_id = request.get("id")
    feeds = request.get("feeds")
    start = request.get("start", 0)
    season = request.get("season", 0)
    episode = request.get("episode", 0)
    sites = request.get("sites", {})
    query = request.get("query") or imdb_id
    if (
        not isinstance(imdb_id, str)
        or not IMDB_ID.fullmatch(imdb_id)
        or not isinstance(feeds, list)
        or len(feeds) > MAX_FEEDS
        or not isinstance(sites, dict)
        or len(sites) > MAX_FEEDS
        or not isinstance(query, str)
        or len(query) > 300
        or not bounded_integer(start, 0, len(feeds))
        or not bounded_integer(season, 0, 500)
        or not bounded_integer(episode, 0, 5000)
    ):
        raise ValueError("Use an IMDb ID, up to 12 feeds, and valid episode numbers")
    errors = []
    list_links = request.get("listLinks") is True
    def lookup(feed):
        site = sites.get(feed) if isinstance(feed, str) else None
        return feed_matches(feed, site, imdb_id, season, episode, opener or build_opener(SiteRedirects()), query, list_links)

    if not list_links:
        for index in range(start, len(feeds)):
            matches, error = lookup(feeds[index])
            if matches:
                return {"match": matches[0], "next": index + 1, "errors": errors}
            if error:
                errors.append(error)
        return {"match": None, "next": len(feeds), "errors": errors}

    links = {}
    def collect(match):
        target = match.get("page") or match["url"]
        if len(links) < 25:
            links.setdefault(target, {"site": match["site"], "kind": "provider" if match.get("page") else match["kind"], "url": target})

    with ThreadPoolExecutor(max_workers=4) as pool:
        providers = pool.submit(official_provider_links, imdb_id, opener or build_opener(NoRedirects())) if request.get("providerLinks") is True and not episode else None
        for matches, error in pool.map(lookup, feeds[start:]):
            for match in matches:
                collect(match)
            if error:
                errors.append(error)
        if providers:
            try:
                for match in providers.result():
                    collect(match)
            except LOOKUP_ERRORS:
                errors.append("Provider links")
    return {"match": None, "next": len(feeds), "errors": errors, "links": list(links.values())}


def main():
    parser = argparse.ArgumentParser(description="Find the next authorized Orbit AutoStream source")
    parser.add_argument("--imdb-id", help="IMDb title ID for website lookup")
    parser.add_argument("--link", action="append", default=[], help="Repeatable HTTPS website or watch-page URL")
    parser.add_argument("--list-links", action="store_true", help="List available title pages and direct links")
    parser.add_argument("--query", help="Search words sent to each website's GET search form")
    parser.add_argument("--season", type=int, default=0)
    parser.add_argument("--episode", type=int, default=0)
    args = parser.parse_args()
    try:
        if args.link or args.imdb_id:
            request = {"id": args.imdb_id, "feeds": args.link, "sites": {link: link for link in args.link},
                       "query": args.query, "season": args.season, "episode": args.episode,
                       "listLinks": args.list_links, "providerLinks": args.list_links}
        else:
            raw = sys.stdin.buffer.read(MAX_REQUEST_BYTES + 1)
            if len(raw) > MAX_REQUEST_BYTES:
                raise ValueError("AutoStream request is too large")
            request = json.loads(raw)
        result = next_feed_stream(request)
    except (ValueError, RecursionError) as error:
        result = {"error": str(error)}
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
