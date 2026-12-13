#!/usr/bin/env python3
"""Restore only hashed vendor files required by the legacy app archive."""

import argparse
import hashlib
import json
from pathlib import Path
import tarfile


parser = argparse.ArgumentParser()
parser.add_argument("npm_sources", type=Path)
parser.add_argument("source_index", type=Path)
parser.add_argument("member_index", type=Path)
parser.add_argument("base_tree", type=Path)
args = parser.parse_args()
sources = json.loads(args.source_index.read_text())
members = json.loads(args.member_index.read_text())
written = 0
for entry in sources:
    name = entry["package"]
    path = args.npm_sources / f"{name.lstrip('@').replace('/', '_')}-{entry['version']}.tgz"
    assert hashlib.sha256(path.read_bytes()).hexdigest() == entry["package_sha256"]
    with tarfile.open(path) as bundle:
        prefix = f"node_modules/{name}/"
        for file, expected in members.items():
            if not file.startswith(prefix):
                continue
            relative = file.removeprefix(prefix)
            assert ".." not in Path(relative).parts and not Path(relative).is_absolute()
            member = bundle.getmember("package/" + relative)
            assert member.isfile()
            payload = bundle.extractfile(member).read()
            assert hashlib.sha256(payload).hexdigest() == expected, file
            target = args.base_tree / file
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as stream:
                stream.write(payload)
            written += 1
assert written == len(members)
print(f"Restored {written} verified vendor files")
