#!/usr/bin/env python3
"""Reassemble the original overlay base from its checked source payload."""

import argparse
import hashlib
import json
from pathlib import Path
import struct


BASE_SHA256 = "adc9acd2d6c0f1d9bc2abf368b705c3cd3dafcf8d07910f5bf3549abf997b620"


def sha(payload):
    return hashlib.sha256(payload).hexdigest()


def files(directory, prefix=""):
    for name, value in directory["files"].items():
        path = f"{prefix}{name}"
        if "files" in value:
            yield from files(value, f"{path}/")
        elif "link" not in value:
            yield path, value


parser = argparse.ArgumentParser()
parser.add_argument("header", type=Path)
parser.add_argument("tree", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
header_bytes = args.header.read_bytes()
header_length = struct.unpack_from("<I", header_bytes, 4)[0] + 8
json_length = struct.unpack_from("<I", header_bytes, 12)[0]
assert header_length == len(header_bytes)
header = json.loads(header_bytes[16:16 + json_length])
rows = list(files(header))
payload = bytearray(header_bytes)
cursor = 0
packed_count = 0
unpacked_count = 0
for name, file in sorted(rows, key=lambda row: int(row[1].get("offset", -1))):
    relative = Path(name)
    assert not relative.is_absolute() and ".." not in relative.parts
    if file.get("unpacked"):
        unpacked_count += 1
        continue
    assert int(file["offset"]) == cursor
    data = (args.tree / relative).read_bytes()
    assert len(data) == file["size"] and sha(data) == file["integrity"]["hash"], name
    payload.extend(data)
    cursor += len(data)
    packed_count += 1

assert sha(payload) == BASE_SHA256
with args.output.open("xb") as target:
    target.write(payload)
print(json.dumps({
    "sha256": sha(payload),
    "archive_bytes": len(payload),
    "packed_members_verified": packed_count,
    "unpacked_members_recorded_in_header": unpacked_count,
}, indent=2))
