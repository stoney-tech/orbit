#!/usr/bin/env python3
"""Normalize Vite chunk names and require each archived renderer digest."""

import argparse
import hashlib
import json
from pathlib import Path
import re


def stem(path):
    return re.sub(r"-[A-Za-z0-9_-]{8}(\.(?:js|css))$", r"\1", path)


parser = argparse.ArgumentParser()
parser.add_argument("manifest", type=Path)
parser.add_argument("built", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
records = json.loads(args.manifest.read_text())
archive = {key: versions["archive"] for key, versions in records.items() if "archive" in versions}
fresh = {
    stem(file.relative_to(args.built).as_posix()): file.relative_to(args.built).as_posix()
    for file in args.built.rglob("*") if file.is_file()
}
assert set(fresh) == set(archive)
rename = {
    Path(path).name.encode(): Path(archive[key]["path"]).name.encode() for key, path in fresh.items()
    if path != archive[key]["path"]
}
report = []
result = []
for key, source in sorted(fresh.items()):
    original = archive[key]
    payload = (args.built / source).read_bytes()
    for old, new in rename.items():
        payload = payload.replace(old, new)
    sha = hashlib.sha256(payload).hexdigest()
    entry = {"file": original["path"], "sha256": sha, "exact": sha == original["sha256"]}
    report.append(entry)
    result.append((original["path"], payload))
print(json.dumps({
    "files": len(report),
    "matched_archived_bytes": sum(row["exact"] for row in report),
    "changed_hash_names": len(rename),
    "files_with_different_content": [row for row in report if not row["exact"]],
}, indent=2))
if not all(row["exact"] for row in report):
    raise SystemExit("Historical renderer content did not match")
for path, data in result:
    file = args.output / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(data)
