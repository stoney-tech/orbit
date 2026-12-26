#!/usr/bin/env python3
"""Private discovery adapter for Orbit Android. Returns only release titles, hashes and sizes."""

import argparse
import hmac
import ipaddress
import json
import re
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import parse_qs, urlsplit


def private_ipv4(value):
    address = ipaddress.IPv4Address(value)
    if not any(address in ipaddress.IPv4Network(network) for network in
               ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("A private LAN address is required")
    return str(address)


def query_for(params):
    def value(key):
        fields = params.get(key, [])
        return fields[0] if len(fields) == 1 else ""

    title = value("title").strip()
    year, season, episode = (value(key) for key in ("year", "season", "episode"))
    if not title or len(title) > 180 or any(ord(character) < 32 for character in title):
        raise ValueError("Invalid title")
    if season or episode:
        if not re.fullmatch(r"[0-9]{1,3}", season) or not re.fullmatch(r"[0-9]{1,4}", episode) or int(episode) == 0:
            raise ValueError("Invalid episode")
        return title, f"{title} S{int(season):02d}E{int(episode):02d}"
    if year and not re.fullmatch(r"[0-9]{4}", year):
        raise ValueError("Invalid year")
    return title, f"{title} {year}".strip()


def lookup_rows(items, params):
    """Move exact episode labels ahead of loose keyword hits before applying the client limit.

    This is discovery ranking only. Preserve the original title and hash. The client
    still checks the edition, user confirmation, and the exact playable child.
    """
    if not params.get("season") or not params.get("episode"):
        return release_rows(items)
    title = params["title"][0]
    year = params.get("year", [""])[0]
    season, episode = int(params["season"][0]), int(params["episode"][0])

    def words(value):
        return re.findall(r"[^\W_]+", value.casefold())

    expected = words(title)
    marker = re.compile(r"(?<![a-z0-9])(?:s(\d{1,2})[ ._-]*e(\d{1,3})|(\d{1,2})x(\d{1,3}))(?![a-z0-9])", re.I)

    def requested(item):
        label = item["title"]
        hits = list(marker.finditer(label))
        if len(hits) != 1 or not expected:
            return False
        hit = hits[0]
        if (int(hit[1] or hit[3]), int(hit[2] or hit[4])) != (season, episode):
            return False
        prefix = words(label[:hit.start()])
        if year and prefix == expected + [year]:
            prefix = prefix[:-1]
        tail = label[hit.end():]
        return (prefix == expected and not re.search(
            r"(?i)^[ ._]*[-+&][ ._]*(?:e\d|\d{1,3}(?!\d))|(?<![a-z0-9])(?:sample|trailer|extras?|bonus|featurette|e\d{1,3})(?![a-z0-9])",
            tail,
        ))

    # Python's stable sort retains the indexer's quality order within each group.
    # Leave other rows available for aliases and packs supported by the client.
    return release_rows(sorted(items, key=lambda item: not requested(item)))


def release_rows(items):
    matches = {}
    for item in items:
        if item.get("poor_source"):
            continue
        topics = parse_qs(urlsplit(item["magnet"]).query).get("xt", [])
        for topic in topics:
            match = re.fullmatch(r"urn:btih:([a-f0-9]{40})", topic, re.IGNORECASE)
            if match:
                digest = match[1].lower()
                matches.setdefault(digest, {"hash": digest, "title": item["title"][:240], "size": item["size_bytes"]})
        if len(matches) >= 30:
            break
    return list(matches.values())[:30]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--desktop-module", type=Path, required=True)
    parser.add_argument("--bind", type=private_ipv4, required=True)
    parser.add_argument("--tablet", type=private_ipv4, required=True)
    parser.add_argument("--port", type=int, default=8791)
    parser.add_argument("--state", type=Path, required=True)
    args = parser.parse_args()
    sys.path.insert(0, str(args.desktop_module))
    from norbits_torrent_search import indexer_config, search

    indexer = indexer_config()
    if urlsplit(indexer.get("url", "")).hostname != "127.0.0.1":
        parser.error("Configure the existing loopback Torznab indexer first")
    token = (args.state / "token").read_text().strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        parser.error("The tablet access token is invalid")
    slots = BoundedSemaphore(2)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(15)
            super().setup()

        def log_message(self, *_):
            pass

        def reply(self, status, result):
            body = json.dumps(result, separators=(",", ":")).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.client_address[0] != args.tablet or not hmac.compare_digest(
                self.headers.get("Authorization", "").encode(), f"Bearer {token}".encode()
            ):
                self.reply(401, {"error": "Pair this tablet again"})
                return
            route = urlsplit(self.path)
            if route.path != "/lookup":
                self.reply(404, {"error": "Unknown route"})
                return
            try:
                params = parse_qs(route.query, max_num_fields=4)
                title, query = query_for(params)
            except ValueError:
                self.reply(400, {"error": "Invalid media identity"})
                return
            if not slots.acquire(blocking=False):
                self.reply(429, {"error": "Indexer busy"})
                return
            try:
                items = search(indexer["url"], indexer.get("api_key", ""), query, title_query=title)
                rows = lookup_rows(items, params)
            except Exception:
                self.reply(502, {"error": "Indexer search failed"})
            else:
                self.reply(200, {"results": rows})
            finally:
                slots.release()

    server = ThreadingHTTPServer((args.bind, args.port), Handler)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.minimum_version = ssl.TLSVersion.TLSv1_2
    tls.load_cert_chain(args.state / "certificate.pem", args.state / "key.pem")
    server.socket = tls.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    server.serve_forever()


if __name__ == "__main__":
    main()
