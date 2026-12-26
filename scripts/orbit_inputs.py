"""Optional offline compiler for local native generation only. Never install into shared-app-inputs."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

FLAGS = "ci --offline --ignore-scripts --workspaces=false --include=dev --no-audit --no-fund".split()
LINKS = ("app", "public", "lib")
TS = "node_modules/typescript"
# Reviewed source and full locked npm ci reference. Re-audit consumers before updating these pins.
COMPILER = "556af2c6b5af74a1d2f97e944aeb42f48a5f560a3d39121035068ef28b0d1cd9"
PINS = {
    "shared-app-inputs/package.json": "e3cc14eef08c768cd0d7e5be4221bf3a888e6291c969df05db8dcf7ab8a923b6",
    "shared-app-inputs/package-lock.json": "94cc1aded22434ece8fbc77f19e17cbde730bafcc431b7421cb506917578e943",
    "shared-app-inputs/.npmrc": "a3909ac0447c469fda12c57374993be70f47ce73e49fd3124678c7c047f2214d",
    "android/scripts/sync-visualizer-core.cjs": "9fec46a700953ec1986fd3995c990b686dae88c8e340ba73cb95382f3f9ffc81",
    **{f"{p}/scripts/generate-website-xbox.cjs": "57bdc9045f89c83966d287b80126313d98b04f5ee6a226c2f86f97e4b04a7633"
       for p in ("android", "fire-tv")},
}


def require(valid, reason):
    if not valid:
        raise ValueError(reason)


def inputs(root):
    site = root / "shared-app-inputs"
    for name, digest in PINS.items():
        f = root / name
        require(f.is_file() and f.resolve() == f and hashlib.sha256(f.read_bytes()).hexdigest() == digest,
                f"missing or changed {name}, review the native inputs before reuse")
    for name in LINKS:
        tree = site / name
        require(tree.is_dir() and not tree.is_symlink() and not any(f.is_symlink() for f in tree.rglob("*")),
                f"missing or linked input {name}")
    for name in ("xbox-math", "strands-core", "strands-visual", "oscilloscope-core",
                 "falling-lines-core", "reactive-graphics-core"):
        require((site / "app" / (name + ".ts")).is_file(), f"missing {name} source")
    for name in ("xbox-scene.js", "dimension-scenes.glsl"):
        require((site / "public/visuals" / name).is_file(), f"missing {name} source")
    for name in ("universal-media/catalogue", "torbox-python", "torznab-discovery", "publisher-discovery", "playback-extras"):
        require((site / "lib" / name).is_dir(), f"missing asset directory {name}")
    lock = json.loads((site / "package-lock.json").read_bytes())
    meta = lock["packages"][TS]  # exact version, URL and SHA-512 integrity from reviewed v3 lock
    require(meta["version"] == lock["packages"][""]["devDependencies"]["typescript"] == "5.9.3"
            and not any(k in meta for k in ("dependencies", "optionalDependencies", "peerDependencies")),
            "compiler is not standalone or its version changed")
    package = {"name": "orbit-native-generator", "version": "0.0.0", "devDependencies": {"typescript": meta["version"]}}
    projected = {"name": package["name"], "version": package["version"], "requires": True,
                 "lockfileVersion": 3, "packages": {"": package, TS: meta}}
    env = dict(PATH=os.environ["PATH"], HOME=str(Path.home()), npm_config_globalconfig=os.devnull,
               npm_config_userconfig=str(site / ".npmrc"), npm_config_logs_max="0")
    node, npm = shutil.which("node"), shutil.which("npm")
    require(node and npm, "node and npm required on PATH")
    cli = Path(npm).resolve()
    manager = json.loads((cli.parent.parent / "package.json").read_bytes())
    require(manager["name"] == "npm" and cli.name == "npm-cli.js", "standard npm CLI required")
    expr = "JSON.stringify([process.versions.node, process.versions.modules, process.platform, process.arch])"
    runtime = json.loads(subprocess.check_output([node, "-p", expr], env=env, stderr=subprocess.DEVNULL, timeout=10))
    require(tuple(map(int, runtime[0].split(".")[:2])) >= (22, 13), "Node >=22.13.0 required")
    stamp = {"pins": PINS, "flags": FLAGS, "runtime": runtime, "npm": manager["version"], "compiler": COMPILER}
    return site, env, {"package.json": dict(package, private=True), "package-lock.json": projected, "inputs.json": stamp}


def layout(folder, names):
    require(not folder.is_symlink() and folder.is_dir() and {f.name for f in folder.iterdir()} == set(names),
            f"missing, linked or unexpected contents in {folder.name}")


def check(folder, site, files):
    layout(folder, [*files, *LINKS, "node_modules"])
    for name in LINKS:
        require((folder / name).readlink() == site / name, "wrong generator input link")
    modules = folder / "node_modules"
    layout(modules, [".bin", ".package-lock.json", "typescript"])
    layout(modules / ".bin", ["tsc", "tsserver"])
    for name in ("tsc", "tsserver"):
        require((modules / ".bin" / name).readlink() == Path("../typescript/bin") / name, "wrong executable link")
    lock = files["package-lock.json"]
    hidden = dict(lock, packages={TS: lock["packages"][TS]})
    for name, expected in {**files, "node_modules/.package-lock.json": hidden}.items():
        f = folder / name
        require(not f.is_symlink() and f.is_file() and f.stat().st_nlink == 1
                and json.loads(f.read_bytes()) == expected, f"stale or invalid {name}")
    compiler = folder / TS
    require(not compiler.is_symlink() and compiler.is_dir(), "expected local compiler")
    digest = hashlib.sha256()
    for f in sorted(compiler.rglob("*")):
        require(not f.is_symlink(), "linked compiler member")
        if f.is_dir():
            continue
        require(f.is_file() and f.stat().st_nlink == 1, "unexpected compiler member")
        digest.update(str(f.relative_to(compiler)).encode() + b"\0" + hashlib.sha256(f.read_bytes()).digest())
    require(digest.hexdigest() == COMPILER, "compiler differs from full locked installation")


def prepare(root, install):
    try:
        root = Path(root).resolve(strict=True)
        base = root / ".gradle"
        require(not base.is_symlink(), "refusing linked .gradle")
        dest = base / "orbit-generator"
        site, env, files = inputs(root)
        if install and not os.path.lexists(dest):
            base.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(dir=base, prefix=".generator-") as tmp:
                stage = Path(tmp)
                for name, body in files.items():
                    (stage / name).write_text(json.dumps(body) + "\n")
                result = subprocess.run(["npm", *FLAGS], env=env, cwd=stage, timeout=90,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                if result.returncode:
                    raise subprocess.CalledProcessError(result.returncode, "npm ci")
                for name in LINKS:
                    (stage / name).symlink_to(site / name, target_is_directory=True)
                check(stage, site, files)
                require(not os.path.lexists(dest), "generator directory appeared during setup")
                stage.rename(dest)
        else:
            check(dest, site, files)
        return dest
    except subprocess.CalledProcessError:
        raise
    except (OSError, KeyError, subprocess.SubprocessError, RuntimeError, TypeError) as exc:
        raise ValueError(f"native generator unavailable ({type(exc).__name__})") from exc


def verify(root):
    """Read-only doctor check. Return the verified Path or raise ValueError."""
    return prepare(root, False)


def main(root=Path.cwd()):
    try:
        print("Verified native generator. Use -PorbitWebsite=" + str(prepare(root, True)))
        return 0
    except subprocess.CalledProcessError as exc:
        print(f"Native generator blocked. Offline tool exited {exc.returncode}. Check Node and local npm cache.", file=sys.stderr)
        return exc.returncode if exc.returncode > 0 else 128 - exc.returncode
    except ValueError as exc:
        print(f"Native generator blocked: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
