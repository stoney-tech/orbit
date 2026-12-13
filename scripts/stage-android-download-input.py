#!/usr/bin/env python3
"""Copy the already supported, pinned yt-dlp payload into the Android build trees."""

from argparse import ArgumentParser
import hashlib
from pathlib import Path
from shutil import copyfileobj


EXPECTED_BYTES = 3_073_120
EXPECTED_SHA256 = "e8665ed64d6b9172773e812f891fb707a0cb1ee8d9ef4fc1acb00cabee4c5256"


def matches(path):
    with path.open("rb") as source:
        return (path.stat().st_size == EXPECTED_BYTES
                and hashlib.file_digest(source, "sha256").hexdigest() == EXPECTED_SHA256)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="Official yt-dlp 2026.11.23 zipapp")
    args = parser.parse_args()
    if not matches(args.file):
        parser.exit(1, "The yt-dlp input does not match the version already pinned by Orbit.\n")

    root = Path(__file__).resolve().parents[1]
    for platform in ("android", "fire-tv"):
        target = root / platform / "app/src/main/res/raw/orbit_ytdlp"
        if target.resolve() != target or (target.exists() and not matches(target)):
            parser.exit(1, f"The existing {platform} build input needs inspection.\n")
        if target.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with args.file.open("rb") as source, target.open("xb") as output:
            copyfileobj(source, output)
    print("Verified the existing yt-dlp build input for Android and Fire TV.")


if __name__ == "__main__":
    main()
