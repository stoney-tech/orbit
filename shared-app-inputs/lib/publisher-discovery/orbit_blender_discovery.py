"""Resolve licensed Blender Open Movies to live publisher torrent references."""

import argparse
import hashlib
import json
import ssl
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPSHandler, HTTPRedirectHandler, ProxyHandler, Request, build_opener
from uuid import UUID


HOST = "video.blender.org"
ORIGIN = "https://" + HOST
CHANNEL = "blender_open_movies"

# Original release years come from Blender Studio's films catalogue. PeerTube's
# upload dates can be much later, and several films share names with other works.
FILMS = (
    ("Agent 327: Operation Barbershop", 2017, "Agent 327: Operation Barbershop"),
    ("Big Buck Bunny", 2008, "Big Buck Bunny"),
    ("Caminandes 2: Gran Dillama", 2013, '"Caminandes 2: Gran Dillama" - Blender Animated Short'),
    ("Caminandes 3: Llamigos", 2016, "Caminandes 3: Llamigos - Funny 3D Animated Short"),
    ("Charge", 2022, "Charge - Blender Open Movie"),
    ("Coffee Run", 2020, "Coffee Run - Blender Open Movie"),
    ("Cosmos Laundromat", 2015, "Cosmos Laundromat - First Cycle. Official Blender Foundation release."),
    ("Elephants Dream", 2006, "Elephants Dream"),
    ("Glass Half", 2015, "Glass Half - Blender animated cartoon"),
    ("Hero", 2018, "HERO – Blender Grease Pencil Showcase"),
    ("Sintel", 2010, "Sintel - Third Open Movie by Blender Foundation"),
    ("Spring", 2019, "Spring - Blender Open Movie"),
    ("Sprite Fright", 2021, "Sprite Fright - Open Movie by Blender Studio"),
    ("Tears of Steel", 2012, "Tears of Steel - Blender VFX Open Movie"),
    ("The Daily Dweebs", 2017, "The Daily Dweebs"),
    ("Wing It!", 2023, "WING IT! - Blender Open Movie"),
)


class InvalidPublisherData(ValueError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def normalize(title):
    text = unicodedata.normalize("NFKC", title).casefold()
    return " ".join("".join(char if char.isalnum() else " " for char in text).split())


def read(opener, url, limit):
    uri = urlsplit(url)
    if uri.scheme != "https" or uri.netloc != HOST or uri.fragment:
        raise InvalidPublisherData("unexpected publisher origin")
    request = Request(url, headers={"User-Agent": "Orbit Blender discovery"})
    with opener.open(request, timeout=6) as reply:
        payload = reply.read(limit + 1)
    if len(payload) > limit:
        raise InvalidPublisherData("publisher response is too large")
    return payload


def torrent_file(data):
    # Hash the original bencoded info bytes. Re-encoding changes the identity.
    def token(index, depth=0):
        if depth > 16 or index >= len(data):
            raise InvalidPublisherData("invalid bencode nesting")
        mark = data[index]
        if mark == ord("i"):
            end = data.index(b"e", index + 1)
            number = data[index + 1:end]
            if not 0 < len(number) <= 20:
                raise InvalidPublisherData("invalid integer")
            return int(number), end + 1
        if mark in b"dl":
            items = {} if mark == ord("d") else []
            index += 1
            while index < len(data) and data[index] != ord("e"):
                value, index = token(index, depth + 1)
                if isinstance(items, list):
                    items.append(value)
                    continue
                if not isinstance(value, bytes) or value in items:
                    raise InvalidPublisherData("invalid dictionary key")
                items[value], end = token(index, depth + 1)
                if depth == 0 and value == b"info":
                    items["hash"] = hashlib.sha1(data[index:end]).hexdigest()
                index = end
            if index == len(data):
                raise InvalidPublisherData("unterminated collection")
            return items, index + 1
        end = data.index(b":", index, min(index + 10, len(data)))
        size = int(data[index:end])
        if not 0 <= size <= len(data) - end - 1:
            raise InvalidPublisherData("invalid string length")
        return data[end + 1:end + 1 + size], end + 1 + size

    try:
        root, end = token(0)
        if end != len(data) or not isinstance(root, dict):
            raise InvalidPublisherData("invalid torrent")
        info = root[b"info"]
        name = info[b"name"].decode("utf-8")
        size = info[b"length"]
        if (b"files" in info or type(size) is not int or size <= 0 or len(name) > 180 or
            any(char in "/\\" or not char.isprintable() for char in name) or not name.lower().endswith(".mp4")):
            raise InvalidPublisherData("expected one MP4")
        return {"hash": root["hash"], "name": name, "bytes": size}
    except (KeyError, TypeError, AttributeError, ValueError) as failure:
        raise InvalidPublisherData("invalid movie metainfo") from failure


def is_published(row, expected_name):
    if not isinstance(row, dict):
        return False
    channel = row.get("channel") or {}
    privacy = row.get("privacy") or {}
    licence = row.get("licence") or {}
    return (row.get("isLocal") is True and row.get("isLive") is False and privacy.get("id") == 1
            and channel.get("host") == HOST and channel.get("name") == CHANNEL
            and licence.get("id") in (None, 1, 2)
            and normalize(row.get("name") or "") == normalize(expected_name))


def search(title, year, opener=None):
    film = next((row for row in FILMS if normalize(row[0]) == normalize(title) and row[1] == year), None)
    if film is None:
        return {"status": "outside_catalogue", "references": []}
    if opener is None:
        opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context()), NoRedirect())
    canonical, _, publisher_title = film
    parameters = urlencode({"count": 50, "search": canonical, "isLive": "false"})
    route = f"{ORIGIN}/api/v1/video-channels/{CHANNEL}/videos?{parameters}"
    rows = json.loads(read(opener, route, 512_000))["data"]
    if not isinstance(rows, list) or len(rows) > 50:
        raise InvalidPublisherData("invalid catalogue response")
    candidates = [row for row in rows if is_published(row, publisher_title)]
    if len(candidates) != 1:
        return {"status": "not_listed" if not candidates else "ambiguous", "references": []}
    uid = str(UUID(candidates[0]["uuid"]))
    detail = json.loads(read(opener, f"{ORIGIN}/api/v1/videos/{uid}", 512_000))
    if detail.get("uuid") != uid or not is_published(detail, publisher_title):
        raise InvalidPublisherData("publisher identity changed")
    files = detail["files"]
    if not isinstance(files, list):
        raise InvalidPublisherData("invalid publisher files")
    references = {}
    variants = [item for item in files if isinstance(item, dict) and isinstance(item.get("torrentUrl"), str)]
    for variant in variants[:5]:
        try:
            entry = torrent_file(read(opener, variant["torrentUrl"], 524_288))
        except InvalidPublisherData:
            continue
        if entry["bytes"] == variant.get("size"):
            references[entry["hash"]] = entry
    if variants and not references:
        raise InvalidPublisherData("publisher torrents could not be verified")
    return {"status": "found" if references else "no_files", "references": list(references.values())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("title")
    parser.add_argument("year", type=int)
    args = parser.parse_args()
    try:
        result = search(args.title, args.year)
    except HTTPError as failure:
        result = {"status": "http_error", "code": failure.code}
    except URLError as failure:
        result = {"status": "timeout" if isinstance(failure.reason, TimeoutError) else "network_error"}
    except TimeoutError:
        result = {"status": "timeout"}
    except (ValueError, KeyError, TypeError, AttributeError):
        result = {"status": "invalid_response"}
    except OSError:
        result = {"status": "network_error"}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
