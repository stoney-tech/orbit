"""Validate private Fire TV artwork and optionally stage it from a directory or APK."""
import argparse
from pathlib import Path
import shutil
import tempfile
from zipfile import BadZipFile, ZipFile

HERE = Path(__file__).resolve().parent
NAMES = (HERE / "vivid-assets.txt").read_text(encoding="utf-8").splitlines()
LOCAL = HERE.parent / "app/local-vivid-assets"


def read_assets(source):
    if source.is_dir():
        folder = source / "vivid-tv" if (source / "vivid-tv").is_dir() else source
        for name in NAMES:
            path = folder / name
            if not path.is_file():
                raise ValueError(f"missing Vivid asset: {path}")
            yield name, path.read_bytes()
    elif source.is_file() and source.suffix.lower() == ".apk":
        with ZipFile(source) as apk:
            paths = apk.namelist()
            for name in NAMES:
                path = f"assets/vivid-tv/{name}"
                if paths.count(path) != 1:
                    raise ValueError(f"missing or duplicate Vivid asset: {path} in {source.name}")
                yield name, apk.read(path)
    else:
        raise ValueError(f"missing Vivid assets directory or APK: {source}")


def stage(source, output):
    if len(set(NAMES)) != 11 or len(NAMES) != 11:
        raise ValueError("expected 11 distinct names in vivid-assets.txt")
    # Finish checking the entire pack before replacing any previously staged files.
    with tempfile.TemporaryDirectory() as tmp:
        for name, data in read_assets(source):
            if not data:
                raise ValueError(f"empty Vivid asset: {name}")
            if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
                raise ValueError(f"invalid WebP header: {name}")
            if output:
                (Path(tmp) / name).write_bytes(data)
        if output:
            target = output / "vivid-tv"
            target.mkdir(parents=True, exist_ok=True)
            for name in NAMES:
                shutil.copyfile(Path(tmp) / name, target / name)
    print(f"Verified {len(NAMES)} Vivid assets in {source.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="validate without staging")
    mode.add_argument("--output", type=Path, default=LOCAL, help="asset root (default: app/local-vivid-assets)")
    args = parser.parse_args()
    try:
        stage(args.source, None if args.check else args.output)
    except (OSError, ValueError, BadZipFile) as error:
        parser.error(str(error))
