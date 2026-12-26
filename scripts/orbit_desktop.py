"""Offline Linux x64 overlay tooling. No runtime installation or full site install."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

from orbit_inputs import COMPILER, FLAGS, LINKS, PINS as NATIVE_PINS, layout, require

SITE = "linux-release/work/orbit-about-website/.sites-checkout"
SOURCE = "linux-release/work/orbit-ui-native/source"
PINS = {
    "shared-app-inputs/.npmrc": NATIVE_PINS["shared-app-inputs/.npmrc"],
    f"{SITE}/package.json": "ba64427d8037003335cacf6ea71b2bd7324142d3aca6fd998a6631b4fd150fa9",
    f"{SITE}/package-lock.json": "86b60f25729b86718cd4a4167f735fc610681a24c9865b7276cca32da29a2f0e",
    f"{SITE}/tsconfig.json": "a4c1cc83b63ef9d39641d3babaefffa063dccbbc93338e18017b5013d713163e",
    f"{SOURCE}/build-overlay.cjs": "865261649b1631044bf95d7d27aef03b8026e0ff1811b833e4fb4f4d539b573a",
    "linux-release/work/orbit-ui-native/baseline/connector-video-match.cjs": "b2d198a98000f5ceb8f9ab1bd4aa61f0b8d29c999831f3f09ebc69fc7bac2c79",
    f"{SOURCE}/repack.cjs": "c332f00cce6d3926038ec9face6fef6dc45311bbba9ae967f0a31041c9fec165",
}
# H102 path + NUL + SHA-256 convention, measured from the three SRI-verified tarballs.
TREES = {
    "typescript": COMPILER,
    "esbuild": "097e0eecd0251db4d233ca2f2f8ccaeb6ebe757d5568970b602061c988420940",
    "@esbuild/linux-x64": "dd8c3a5061cafdebd4bdb139af61cf2de465912e22d845b83d36b60836852737",
}
ARGS = [*FLAGS, "--include=optional"]
VIEWS = (*LINKS, "tsconfig.json")


def inputs(root):
    site = root / SITE
    for name, pin in PINS.items():
        f = root / name
        require(f.resolve() == f and f.is_file() and hashlib.sha256(f.read_bytes()).hexdigest() == pin,
                f"review changed or missing overlay input {name}")
    for name in LINKS:
        tree = site / name
        require(tree.is_dir() and not tree.is_symlink() and not any(f.is_symlink() for f in tree.rglob("*")),
                f"missing or linked desktop input {name}")
    for name in ("app/visualizer.tsx", "app/orbit-orb-scene.ts", "lib/universal-media/index.ts",
                 "public/orbit-brand-512.png", "public/visuals/xbox-scene.js", "public/visuals/orbit-channel-topology.js",
                 "lib/publisher-discovery/orbit_blender_discovery.py"):
        require((site / name).is_file(), f"missing desktop input {name}")
    node, npm = shutil.which("node"), shutil.which("npm")
    require(node and npm, "node and npm required on PATH")
    cli = Path(npm).resolve()
    manager = json.loads((cli.parent.parent / "package.json").read_bytes())
    require(cli.name == "npm-cli.js" and manager["name"] == "npm", "standard npm CLI required")
    env = dict(PATH=os.environ["PATH"], HOME=str(Path.home()), npm_config_globalconfig=os.devnull,
               npm_config_userconfig=str(root / "shared-app-inputs/.npmrc"), npm_config_logs_max="0")
    expr = "JSON.stringify([process.versions.node, process.versions.modules, process.platform, process.arch])"
    runtime = json.loads(subprocess.check_output([node, "-p", expr], env=env, stderr=subprocess.DEVNULL, timeout=10))
    require(runtime[0].startswith("24.") and runtime[2:] == ["linux", "x64"], "requires Linux x64 Node 24")
    packages = json.loads((site / "package-lock.json").read_bytes())["packages"]
    direct = {"typescript": "5.9.3", "esbuild": "0.28.2"}
    meta = dict(name="orbit-desktop-compiler", version="0.0.0", devDependencies=direct)
    # Keep all optional platform records. npm selects the matching binary offline.
    projection = {"": meta}
    for name, version in {**direct, **packages["node_modules/esbuild"]["optionalDependencies"]}.items():
        key = "node_modules/" + name
        entry = packages[key]
        require(entry["version"] == version and entry["integrity"].startswith("sha512-"),
                "review overlay dependency versions and integrity")
        projection[key] = entry
    lock = dict(name=meta["name"], version=meta["version"], requires=True, lockfileVersion=3, packages=projection)
    stamp = dict(pins=PINS, flags=ARGS, runtime=runtime, npm=manager["version"], trees=TREES)
    return site, env, {"package.json": dict(meta, private=True), "package-lock.json": lock, "inputs.json": stamp}


def check(folder, site, files):
    layout(folder, [*files, *VIEWS, "node_modules"])
    require(folder.stat().st_uid == os.geteuid() and not folder.stat().st_mode & 0o077, "non-private compiler directory")
    for name in VIEWS:
        require((folder / name).readlink() == site / name, "wrong desktop source link")
    modules = folder / "node_modules"
    layout(modules, [".bin", ".package-lock.json", "typescript", "esbuild", "@esbuild"])
    layout(modules / "@esbuild", ["linux-x64"])
    bins = {"tsc": "typescript/bin/tsc", "tsserver": "typescript/bin/tsserver", "esbuild": "esbuild/bin/esbuild"}
    layout(modules / ".bin", bins)
    for name, target in bins.items():
        require((modules / ".bin" / name).readlink() == Path("..") / target, "wrong compiler executable link")
    for name in (*files, "node_modules/.package-lock.json"):
        f = folder / name
        require(not f.is_symlink() and f.is_file() and f.stat().st_nlink == 1, "unsafe compiler metadata")
        actual = json.loads(f.read_bytes())
        if name in files:
            require(actual == files[name], f"stale desktop {name}")
        else:
            entries = files["package-lock.json"]["packages"]
            require(actual["packages"] == {"node_modules/" + n: entries["node_modules/" + n] for n in TREES},
                    "stale installed compiler lock")
    for package, pin in TREES.items():
        tree = modules / package
        require(not tree.is_symlink() and tree.is_dir(), "missing or linked compiler package")
        digest = hashlib.sha256()
        for f in sorted(tree.rglob("*")):
            require(not f.is_symlink(), "linked compiler member")
            if not f.is_dir():
                require(f.is_file() and f.stat().st_nlink == 1, "unsafe compiler member")
                digest.update(str(f.relative_to(tree)).encode() + b"\0" + hashlib.sha256(f.read_bytes()).digest())
        require(digest.hexdigest() == pin, f"changed {package} compiler tree")
    require(os.access(modules / "@esbuild/linux-x64/bin/esbuild", os.X_OK), "esbuild binary cannot execute")


def prepare(root, install=True):
    try:
        root = Path(root).resolve(strict=True)
        site, env, files = inputs(root)
        base = root / ".gradle"
        require(not base.is_symlink(), "refusing linked .gradle")
        dest = base / "orbit-desktop"
        if install and not os.path.lexists(dest):
            base.mkdir(mode=0o700, exist_ok=True)
            fd = os.open(base, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                require(not os.path.lexists(dest), "desktop setup already completed")
                with tempfile.TemporaryDirectory(dir=base, prefix=".desktop-") as tmp:
                    stage = Path(tmp)
                    for name, data in files.items():
                        (stage / name).write_text(json.dumps(data) + "\n")
                    subprocess.run(["npm", *ARGS], cwd=stage, env=env, check=True, timeout=90,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    for name in VIEWS:
                        (stage / name).symlink_to(site / name)
                    check(stage, site, files)
                    require(not os.path.lexists(dest), "desktop setup collision")
                    stage.rename(dest)
            finally:
                os.close(fd)
        else:
            check(dest, site, files)
        return dest / "node_modules/typescript"
    except subprocess.CalledProcessError:
        raise
    except (OSError, KeyError, TypeError, RuntimeError, subprocess.SubprocessError) as exc:
        raise ValueError(f"desktop compiler unavailable ({type(exc).__name__})") from exc


def verify(root):
    """Read-only verification. Return the absolute TypeScript argument for build-overlay.cjs."""
    return prepare(root, False)


ARCHIVE = {
    "checkpoint/app.asar": "adc9acd2d6c0f1d9bc2abf368b705c3cd3dafcf8d07910f5bf3549abf997b620",
    "baseline/desktop-ui/assets/index-BGeYcVL2.js": "c0feb7e241c1820784eb61f01a5ca015baf8d4ca5311b6a5d36470dcc78bff51",
    "baseline/desktop-ui/assets/index-BnJBFex7.css": "b05fec230cec0575094a41aff4515a23e366db3e80fcf01ac3b7e5b380e155e2",
}
ASAR_ENTRY = "91e89e96324626b140f3e897dffaca6e3cbb1135c4192ce6ceaa0e84af4ba152"
READBACK = r"""
const fs=require('node:fs'), a=require(process.argv[1]);
const read=p=>a.extractFile(process.argv[2],p).toString();
if(JSON.parse(read('package.json')).version!==process.argv[4]) throw Error('version mismatch');
if(!a.extractFile(process.argv[2], 'connector-video-match.cjs').equals(fs.readFileSync(process.argv[5])))
  throw Error('packaged playback matcher mismatch');
const js=read('desktop-ui/assets/index-BGeYcVL2.js');
const match=js.match(/var dimension_scenes_default = ("(?:[^"\\]|\\.)*")/);
if(!match||JSON.parse(match[1])!==fs.readFileSync(process.argv[3],'utf8'))throw Error('shader mismatch');
"""


def digest(path):
    require(path.resolve() == path and path.is_file(), f"missing or linked overlay file {path.name}")
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def overlay_inputs(root, baseline, asar):
    require(asar.parts[-4:] == ("@electron", "asar", "lib", "asar.js") and digest(asar) == ASAR_ENTRY,
            "expected pinned @electron/asar entry")
    meta = asar.parents[1] / "package.json"
    require(meta.resolve() == meta and meta.is_file(), "missing ASAR metadata")
    package = json.loads(meta.read_bytes())
    require(package["name"] == "@electron/asar" and package["version"] == "3.4.1", "require @electron/asar 3.4.1")
    files = {}
    for name, pin in ARCHIVE.items():
        require(digest(baseline / name) == pin, f"stale desktop baseline {name}")
        files[Path("orbit-ui-native") / name] = (baseline / name, pin)
    # The tracked baseline also contains an old node_modules tree. Only the
    # four text inputs below are read by the pinned overlay builder.
    work = root / "linux-release/work"
    paths = ["orbit-about-website/.sites-checkout", "orbit-ui-native/source",
             "orbit-ui-native/checkpoint/app.asar.unpacked",
             "orbit-ytdlp-desktop/app/youtube-local.cjs", "orbit-ytdlp-desktop/app/library-db.cjs",
             *("orbit-ui-native/baseline/" + name for name in
               ("library-db.cjs", "personal-preload.cjs", "catalog-artwork.cjs",
                "connector-video-match.cjs"))]
    unexpected = subprocess.check_output(["git", "--no-optional-locks", "ls-files", "-oz", "--exclude-standard",
                                          "--", *paths], cwd=work, timeout=10)
    require(not unexpected, "review untracked overlay inputs before staging")
    tracked = subprocess.check_output(["git", "--no-optional-locks", "ls-files", "-z", "--", *paths],
                                      cwd=work, timeout=10)
    require(tracked and work.resolve() == work, "missing tracked desktop source")
    for name in tracked.rstrip(b"\0").split(b"\0"):
        rel = Path(os.fsdecode(name))
        if "tests" in rel.parts:
            continue
        require(not rel.is_absolute() and not {"..", "node_modules", ".git"}.intersection(rel.parts)
                and rel not in files, "unexpected desktop source path or collision")
        files[rel] = (work / rel, digest(work / rel))
    return files


def build(root, run, baseline, asar, version, space):
    """Assemble only a private desktop overlay. No --run means a read-only preview."""
    from orbit_build import cancellation, check_volume, exclusive, execute
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?", version),
            "invalid overlay version")
    root, baseline, asar = (Path(p).absolute() for p in (root, baseline, asar))
    with exclusive(root):
        compiler = verify(root)
        files = overlay_inputs(root, baseline, asar)
        shader = root / "shared-app-inputs/public/visuals/dimension-scenes.glsl"
        shader_pin = digest(shader)
        manifest = {str(name): pin for name, (_, pin) in files.items()}
        require(manifest.get("orbit-about-website/.sites-checkout/public/visuals/dimension-scenes.glsl")
                == shader_pin, "stale Linux shader mirror")
        if run is None:
            print("Private Linux overlay preview · inputs verified. Use --run with an empty private directory.")
            return 0
        run = Path(run).absolute()
        require(run.resolve(strict=True) == run and run.is_dir() and run.stat().st_uid == os.getuid()
                and not run.stat().st_mode & 0o077 and not any(run.iterdir())
                and all(folder != run and folder not in run.parents for folder in (root, baseline, asar.parents[1])),
                "use an empty private directory outside the checkout and desktop inputs")
        # Include staged copies, the measured 11 MiB repack and log / filesystem slack.
        need = sum(src.stat().st_size for src, _ in files.values()) + 64 * 1024**2
        check_volume(space, run, need, len(files)+256)
        data = dict(platform="linux", version=version, inputs=manifest, asar_cli_sha=ASAR_ENTRY,
                    shader=shader_pin, utc=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        with (run / "started.json").open("x") as receipt:
            json.dump(data, receipt, indent=2)
        start = time.monotonic()
        data["exit"] = 2
        try:
            # esbuild emits relative importer paths. Reproduce H100's depth and
            # spelling entirely below run, without writing to the old lab.
            tree = run / "tmp/orbit-h100-private/linux-B/work"
            tree.mkdir(parents=True)
            for rel, (src, pin) in files.items():
                dest = tree / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                with src.open("rb") as source, dest.open("xb") as copy:
                    shutil.copyfileobj(source, copy)
                require(digest(dest) == pin, "overlay source changed during staging")
            modules = tree / "orbit-about-website/.sites-checkout/node_modules"
            modules.symlink_to(compiler.parent)
            ui = tree / "orbit-ui-native"
            cwd = run / "one/two/three/four/five/six/seven/eight"
            cwd.mkdir(parents=True)
            out = run / "release/app.asar"
            out.parent.mkdir()
            env = dict(PATH=os.environ["PATH"], HOME=str(run), TMPDIR=str(run / "tmp"),
                       ORBIT_DESKTOP_PACKAGE_VERSION=version)
            jobs = [("repack", ["node", ui / "source/build-overlay.cjs", ui, out, modules / "typescript", asar]),
                    ("verify", ["node", "-e", READBACK, asar, out, shader, version,
                                ui / "baseline/connector-video-match.cjs"])]
            with cancellation():
                for label, args in jobs:
                    code = execute(args, cwd, env, run / (label + ".log"), lambda: None)
                    data[label] = code
                    if code:
                        data["exit"] = code
                        return code
            require(overlay_inputs(root, baseline, asar) == files and digest(shader) == shader_pin
                    and verify(root) == compiler, "overlay inputs changed during build")
            data.update(sha256=digest(out), size=out.stat().st_size,
                        blender_sha256=digest(out.parent / "orbit_blender_discovery.py"), exit=0)
            return 0
        except KeyboardInterrupt:
            data["exit"] = 130
            return 130
        finally:
            data["seconds"] = round(time.monotonic() - start, 6)
            with (run / "result.json").open("x") as receipt:
                json.dump(data, receipt, indent=2)
            print("Linux overlay exit", data["exit"], data.get("sha256", "inspect private logs"), run)


def main(root=Path.cwd()):
    try:
        print("Verified Linux overlay compiler", prepare(root))
        return 0
    except subprocess.CalledProcessError as exc:
        print(f"Offline compiler tool exited {exc.returncode}. Check Node and local npm cache.", file=sys.stderr)
        return exc.returncode if exc.returncode > 0 else 128 - exc.returncode
    except ValueError as exc:
        print(f"Desktop compiler blocked. {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
