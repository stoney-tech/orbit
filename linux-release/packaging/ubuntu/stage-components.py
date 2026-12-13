#!/usr/bin/env python3
"""Stage the pinned runtime and rebuilt Orbit payload for the Ubuntu installer."""

import hashlib
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile


def sha256(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    electron_zip, app_stage, destination = map(Path, sys.argv[1:])
    manifest = json.loads(Path(__file__).with_name("runtime-components.json").read_text(encoding="utf-8"))
    if sha256(electron_zip) != manifest["electronZipSha256"]:
        raise ValueError("The Electron ZIP does not match the pinned Linux x64 build")

    with ZipFile(electron_zip) as archive:
        for file in manifest["electronFiles"]:
            source = archive.getinfo(file["upstream"])
            target = destination / file["installedName"]
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(source) as incoming, target.open("xb") as outgoing:
                shutil.copyfileobj(incoming, outgoing)
            target.chmod(file["mode"])

    for file in manifest["appFiles"]:
        relative = Path(file["path"])
        source = app_stage / relative
        target = destination / relative
        if source.is_symlink() or not source.resolve().is_relative_to(app_stage.resolve()):
            raise ValueError(f"Unexpected application source path: {relative}")
        if sha256(source) != file["sha256"]:
            raise ValueError(f"The rebuilt application component changed: {relative}")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        target.chmod(file["mode"])


if __name__ == "__main__":
    main()
