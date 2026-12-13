"""Copy only the pinned playback members from a locally obtained mpv-android APK."""

from argparse import ArgumentParser
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("platform", choices=("android", "fire-tv"))
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    receipt = json.loads((root / "native-inputs.json").read_text())
    if digest(args.apk) != receipt["mpvAndroidInput"]["sha256"]:
        raise SystemExit("The supplied mpv-android APK does not match the pinned upstream digest.")

    entries = receipt["platforms"][args.platform]
    output = root / args.platform / "app/src/main/jniLibs"
    with ZipFile(args.apk) as package:
        for name, expected in entries.items():
            if not re.fullmatch(r"(arm64-v8a|armeabi-v7a|x86|x86_64)/lib[\w+.-]+\.so", name):
                raise SystemExit(f"Unexpected native input path {name}")
            member = f"lib/{name}"
            metadata = package.getinfo(member)
            with package.open(metadata) as stream:
                if metadata.file_size != expected["bytes"] or (
                    hashlib.file_digest(stream, "sha256").hexdigest() != expected["sha256"]
                ):
                    raise SystemExit(f"Native input changed: {member}")
            path = output / name
            if path.resolve() != path or (path.exists() and digest(path) != expected["sha256"]):
                raise SystemExit(f"Existing native path needs inspection: {path}")

        for name in entries:
            path = output / name
            if path.exists():
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            with package.open(f"lib/{name}") as source, path.open("xb") as target:
                while block := source.read(1024 * 1024):
                    target.write(block)
    print(f"Verified {len(entries)} native input files for {args.platform}.")


if __name__ == "__main__":
    main()
