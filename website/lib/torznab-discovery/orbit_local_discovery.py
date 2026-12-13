"""Normalize a user-selected Torznab RSS catalogue without network access."""

import base64
import json
import re
import sys
import urllib.parse
import xml.etree.ElementTree as ET


MAX_BYTES = 2 * 1024 * 1024
MAX_ITEMS = 2_000
TORZNAB_ATTR = "{http://torznab.com/schemas/2015/feed}attr"
HEX_HASH = re.compile(r"[0-9a-f]{40}", re.I)
BASE32_HASH = re.compile(r"[a-z2-7]{32}", re.I)


class CatalogueError(ValueError):
    pass


def magnet_hashes(magnet):
    if not magnet.lower().startswith("magnet:?"):
        return set()
    hashes = set()
    for key, urn in urllib.parse.parse_qsl(magnet[8:]):
        if key.lower() != "xt" or not urn.lower().startswith("urn:btih:"):
            continue
        value = urn[9:]
        if HEX_HASH.fullmatch(value):
            hashes.add(value.lower())
        elif BASE32_HASH.fullmatch(value):
            hashes.add(base64.b32decode(value.upper()).hex())
    return hashes


def parse_catalogue(data):
    if len(data) > MAX_BYTES:
        raise CatalogueError("too_large")
    xml = data.decode("utf-8-sig")
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", xml, re.I):
        raise CatalogueError("invalid_feed")
    root = ET.fromstring(xml)
    channel = root.find("channel") if root.tag == "rss" else None
    if channel is None or channel.find("error") is not None:
        raise CatalogueError("invalid_feed")

    rows = []
    seen = set()
    for index, item in enumerate(channel.iterfind("item")):
        if index >= MAX_ITEMS:
            raise CatalogueError("too_many_items")
        title = " ".join(item.findtext("title", "").split())
        if not title or len(title) > 220 or "://" in title or "magnet:?" in title.lower():
            continue
        hashes = magnet_hashes(item.findtext("link", "").strip())
        size = item.findtext("size", "").strip()
        for enclosure in item.iterfind("enclosure"):
            hashes.update(magnet_hashes(enclosure.get("url", "").strip()))
            size = size or enclosure.get("length", "").strip()
        for attr in item.iterfind(TORZNAB_ATTR):
            name = attr.get("name", "").lower()
            value = attr.get("value", "").strip()
            if name == "infohash" and HEX_HASH.fullmatch(value):
                hashes.add(value.lower())
            if name == "magneturl":
                hashes.update(magnet_hashes(value))
            if name == "size":
                size = value
        if len(hashes) != 1:
            continue
        infohash = hashes.pop()
        if (title, infohash) in seen:
            continue
        seen.add((title, infohash))
        byte_count = int(size) if re.fullmatch(r"[0-9]{1,18}", size) else None
        rows.append([title, infohash, byte_count or None])
    return rows


def main():
    try:
        result = {"rows": parse_catalogue(sys.stdin.buffer.read(MAX_BYTES + 1))}
    except CatalogueError as exc:
        result = {"error": str(exc)}
    except (UnicodeError, ET.ParseError, LookupError, ValueError):
        result = {"error": "invalid_feed"}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
