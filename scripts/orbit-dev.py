#!/usr/bin/env python3
"""Orbit local preflight and impact map. No deploy, installer, device or arbitrary shell dispatch."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import subprocess
import sys
import time
import fcntl

sys.dont_write_bytecode = True
NATIVE = ("android", "fire-tv")
SOURCES = (*NATIVE, "linux-overlay", "linux-release", "shared-app-inputs")
SYNC = ("LinuxFallingLines.kt", "OrbitScopeCore.kt", "OrbitReactiveCore.kt",
        "falling-lines-core.ts", "oscilloscope-core.ts", "reactive-graphics-core.ts",
        "dimension-scenes.glsl", "sync-visualizer-core.cjs")
RECORDS = "PROJECT_MEMORY PROJECT_STATE ARCHITECTURE DEVELOPMENT_HISTORY DECISIONS KNOWN_ISSUES PERFORMANCE_BASELINE TEST_RESULTS UI_REFERENCES RELEASE_CHECKLIST NEXT_TASK".split()
RULES = ("AGENTS.md", "docs/performance/DEVELOPMENT_MEMORY.md", "NEXT_TASK.md")


def git(root, *args):
    p = subprocess.run(["git", "--no-optional-locks", *args], cwd=root,
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    if p.returncode:
        raise ValueError(f"Git {args[0]} failed. Verify checkout, ancestry and baseline. No empty result inferred.")
    return p.stdout


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def checkout(root):
    if not (root / ".git").exists():
        raise ValueError("No Git root here. Supply the exact app worktree or verify a source manifest manually.")
    top, head = git(root, "rev-parse", "--show-toplevel", "--verify", "HEAD").rstrip(b"\n").rsplit(b"\n", 1)
    if os.fsdecode(top) != str(root):
        raise ValueError("Expected the exact checkout root.")
    if not all((root / name).is_dir() and not (root / name).is_symlink() for name in SOURCES):
        raise ValueError("Expected the integrated Orbit app checkout. Trace other repositories separately.")
    return head.decode()


def changes(root, base, head=None):
    rev = head if head and base == "HEAD" else git(root, "rev-parse", "--verify", "--end-of-options", base+"^{commit}").decode().strip()
    groups = {name: set() for name in ("committed", "index", "working", "untracked")}
    if base != "HEAD":
        git(root, "merge-base", "--is-ancestor", rev, "HEAD")
        data = git(root, "diff", "--no-renames", "--no-ext-diff", "--no-textconv",
                   "--name-only", "-z", rev, "HEAD", "--")
        groups["committed"].update(map(os.fsdecode, data.split(b"\0")[:-1]))
    # One index refresh, no optional index write. Keep both sides of renames and partial staging.
    changes = git(root, "status", "--porcelain=v1", "--no-renames", "--untracked-files=all",
                  "--ignore-submodules=none", "-z")
    for entry in changes.split(b"\0")[:-1]:
        flags, name = entry[:2], os.fsdecode(entry[3:])
        if (not name or entry[2:3] != b" " or flags in (b"AA", b"DD")
                or (flags != b"??" and any(ch not in b" MADT" for ch in flags))):
            raise ValueError("Unresolved index or unexpected status. Inspect before planning.")
        if flags == b"??":
            groups["untracked"].add(name)
        else:
            if flags[:1] != b" ":
                groups["index"].add(name)
            if flags[1:] != b" ":
                groups["working"].add(name)
    return rev, groups


def identity(root, head, base, groups, package):
    """Change detector, never a substitute for the final binary, toolchain or device receipt."""
    h = hashlib.sha256()
    def add(value):
        h.update(os.fsencode(str(value)) + b"\0")
    for v in (root, head, base, package, sys.version, platform.machine(), sha(Path(__file__))):
        add(v)
    h.update(git(root, "ls-files", "-s", "-z"))
    for group, paths in groups.items():
        add(group)
        for name in sorted(paths):
            add(name)
            path = root / name
            if path.parent.resolve() != path.parent:
                raise ValueError("Changed parent link. Inspect source boundary manually.")
            if not os.path.lexists(path):
                add("absent")
                continue
            info = path.lstat()
            add(info.st_mode)
            if path.is_symlink():
                add(os.readlink(path))
            elif stat.S_ISREG(info.st_mode):
                add(sha(path))
            else:
                raise ValueError("Non-file change needs a manual review.")
    return h.hexdigest()


def route(paths):
    jobs = {}
    def need(keys, why):
        for key in keys.split():
            jobs.setdefault(key, set()).add(why)
    for name in paths:
        if not name or name.startswith("/") or ".." in name.split("/") or "\0" in name:
            raise ValueError("Use repository-relative paths only.")
        file = Path(name).name
        top = name.split("/")[0]
        if file in SYNC:
            need("mirrors android fire-tv linux art", "canonical math, GLSL and generated consumers")
        elif file in ("strands-core.ts", "strands-visual.ts"):
            need("mirrors linux art", "Strands is a Linux mirror")
        elif name == "shared-app-inputs/README.md":
            need("docs", "input documentation")
        elif name.startswith("shared-app-inputs/lib/") or name.startswith("tests/"):
            need("android fire-tv linux contracts", "bundled provider assets or cross-platform contract")
        elif file in ("xbox-math.ts", "xbox-scene.js", "generate-website-xbox.cjs"):
            need("android fire-tv linux art", "Xbox generator and independent desktop source comparison")
        elif name.startswith("shared-app-inputs/") and file in ("package.json", "package-lock.json", ".npmrc"):
            need("mirrors android fire-tv setup", "shared compiler graph")
        elif name in ("native-inputs.json", "scripts/stage-android-native.py", "scripts/stage-android-download-input.py"):
            need("android fire-tv setup", "both staging targets")
        elif name in ("scripts/orbit-dev.py", "scripts/orbit_inputs.py", "scripts/test_orbit_dev.py",
                      "scripts/orbit_desktop.py", "scripts/orbit_build.py", "scripts/test_orbit_infra.py"):
            need("workflow", "developer workflow")
        elif top in NATIVE:
            if name.startswith("fire-tv/app/src/mobile/"):
                need("mobile", "mobile-only flavor")
            elif name.startswith(("fire-tv/app/src/fireTv/", "fire-tv/app/src/fireTvDebug/")):
                need("tv-only", "TV-only flavor")
            else:
                need(top, "common TV and mobile source sets" if top == "fire-tv" else "Android app module")
            if any(x in name for x in ("/src/h101/", "/src/publicBeta/", "/src/fireTvRelease/", "/src/release/")):
                need("variant", "non-debug source set")
            if "/src/" in name and "/src/test" not in name:
                need("interface", "native runtime boundary")
        elif name in ("linux-overlay/audio-policy.cjs", "linux-overlay/tests/audio-policy.test.cjs"):
            need("audio", "desktop sink selection")
        elif top in ("linux-overlay", "linux-release"):
            need("linux", "desktop overlay or packaging")
        elif file.endswith(".md") and ("/" not in name or top == "docs"):
            need("docs", "instructions, links and evidence")
            continue
        else:
            need("unknown setup mirrors android fire-tv linux contracts", "unmapped consumer, manual review required")
        if re.search(r"wrapper|\.gradle(\.kts)?$|gradle\.properties|\.toml$|package(-lock)?\.json$|generate-website|sync-visualizer", name):
            need("setup", "invalidate tool, lock and generated-output assumptions")
        if re.search("torbox|provider|resolver|orion|playback|torznab|resume|torrent", name, re.I):
            need("contracts", "playback or source identity")
    if "fire-tv" in jobs or {"tv-only", "mobile"} <= jobs.keys():
        for variant in ("tv-only", "mobile"):
            if variant in jobs:
                jobs.setdefault("fire-tv", set()).update(jobs.pop(variant))
    if "linux" in jobs and "audio" in jobs:
        jobs["linux"].update(jobs.pop("audio"))
    return jobs


def space(path):
    """Free space plus the calling UID's quota. Never assume df reports quota headroom."""
    s = os.statvfs(path)
    free, files = s.f_bavail * s.f_frsize, s.f_favail
    limit = None
    if sys.platform == "linux" and platform.machine() == "x86_64" and ctypes.sizeof(ctypes.c_void_p) == 8:
        # Linux x86-64 __NR_quotactl_fd, QCMD(Q_GETQUOTA, USRQUOTA), struct if_dqblk.
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            q = (ctypes.c_uint64 * 9)()
            if ctypes.CDLL(None).syscall(443, fd, 0x80000700, os.getuid(), ctypes.byref(q)) == 0:
                if q[8] & 3 == 3 and (q[0] or q[1]):
                    limit = max(0, min(x for x in q[:2] if x) * 1024 - q[2])
                if q[8] & 12 == 12 and (q[3] or q[4]):
                    files = min(files, max(0, min(x for x in q[3:5] if x) - q[5]))
        finally:
            os.close(fd)
    return free, limit, files


def volumes(root, needs):
    buckets = {}
    for label, path, amount in [("checkout", root, 0), ("temp", Path(os.getenv("TMPDIR") or "/tmp"), 0), *needs]:
        folder = path.resolve(strict=True)
        labels, existing, total = buckets.get(folder.stat().st_dev, ([], folder, 0))
        buckets[folder.stat().st_dev] = (labels+[label], existing, total+amount)
    ok = True
    for labels, folder, total in buckets.values():
        free, cap, files = space(folder)
        available = min(free, cap) if cap is not None else free
        print("+".join(labels), f"free={free} quota_remaining={cap if cap is not None else 'unknown'} inodes={files} requested={total}")
        if total and cap is None:
            print("Quota unknown · filesystem check only. Confirm independent limits before building.")
        if total > available or not files:
            ok = False
    return ok


def native(root, target, package):
    problems = []
    home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    sdk = Path(home) if home else None
    if not sdk or not (sdk/"platforms/android-37.0/android.jar").is_file():
        problems.append("set ANDROID_HOME with platforms/android-37.0")
    if not sdk or not (sdk/"build-tools/36.0.0/aapt2").is_file():
        problems.append("verify build-tools 36.0.0")
    jdk = Path(os.environ["JAVA_HOME"])/"bin/java" if os.environ.get("JAVA_HOME") else shutil.which("java")
    if not jdk or not re.search(rb'version "25[."]', subprocess.check_output([jdk, "-version"], stderr=subprocess.STDOUT, timeout=8)):
        problems.append("JDK 25 required")
    app = root/target/"app"
    wrapper = root/target/"gradle/wrapper"
    expected = {root/target/"gradlew": "3238afb2aed5cb16eb7d6718077e7138059108f007b54179e9cc157c5a6e0e89",
                wrapper/"gradle-wrapper.jar": "76805e32c009c0cf0dd5d206bddc9fb22ea42e84db904b764f3047de095493f3",
                wrapper/"gradle-wrapper.properties": "b7b34e9e368b0229d3eacd20d644956ad4dce393033556604bc5e839a5e18094"}
    if not os.access(root/target/"gradlew", os.X_OK) or any(
            not f.is_file() or f.resolve() != f or sha(f) != pin for f, pin in expected.items()):
        problems.append("review Gradle wrapper and distribution pin")
    raw = app/"src/main/res/raw/orbit_ytdlp"
    if raw.resolve() != raw or not raw.is_file() or sha(raw) != "e8665ed64d6b9172773e812f891fb707a0cb1ee8d9ef4fc1acb00cabee4c5256":
        problems.append("stage pinned yt-dlp via scripts/stage-android-download-input.py")
    if any(p.resolve() != p for p in (app/"build", root/target/"build", root/target/".gradle")):
        problems.append("inspect external output links before any build")
    if package:
        libs = app/"src/main/jniLibs"
        pins = json.loads((root/"native-inputs.json").read_text())["platforms"][target]
        members = list(libs.rglob("*")) if libs.resolve() == libs else []
        actual = {str(f.relative_to(libs)) for f in members if not f.is_dir()}
        if (not pins or set(pins) != actual or any(f.is_symlink() for f in members) or any(
                ".." in k.split("/") or k.startswith("/") or (libs/k).resolve() != libs/k
                or not (libs/k).is_file() or (libs/k).stat().st_size != v["bytes"] or sha(libs/k) != v["sha256"]
                for k,v in pins.items())):
            problems.append("stage verified mpv members with scripts/stage-android-native.py")
    return problems



def describe(jobs, package):
    for job in sorted(jobs):
        print(f"  {job} ← {', '.join(sorted(jobs[job]))}")
    if "variant" in jobs:
        print("BLOCKED · select the actual release/source profile. Debug unit tasks alone cannot verify it.")
        package = False
    if "docs" in jobs:
        print("Read · inspect changed links, claims and relative targets. git diff --check against base and index.")
    if "workflow" in jobs:
        print("Private fixtures · python3 -B -m unittest discover -s scripts -p 'test_orbit*.py' -v (one owner, once)")
    if "setup" in jobs:
        print("Recheck locks, CI, wrappers and changed consumers. Use the full locked install after dependency edits.")
    if jobs.keys() & {"android", "fire-tv", "tv-only", "mobile", "mirrors"}:
        print("Run from the selected app root. Verify site_source and pins first. Staging yt-dlp writes BOTH native trees.")
        print("One owner, serial wrappers, no clean. Check SDK in this shell. See docs/DEV_WORKFLOW.md.")
        print('  Native-only option from app root after inputs · site_source="$PWD/.gradle/orbit-generator"')
        if "mirrors" in jobs:
            print('Source → regenerate once if needed → node android/scripts/sync-visualizer-core.cjs "$site_source" --check')
        for tree, test, assemble in [
            ("android", ":app:testDebugUnitTest", ":app:assembleDebug"),
            ("fire-tv", (":app:testMobileDebugUnitTest" if "mobile" in jobs else
                         ":app:testFireTvDebugUnitTest" if "tv-only" in jobs else
                         ":app:testFireTvDebugUnitTest :app:testMobileDebugUnitTest"),
             ":app:assembleMobileDebug" if "mobile" in jobs else ":app:assembleFireTvDebug")]:
            if tree in jobs or (tree == "fire-tv" and jobs.keys() & {"tv-only", "mobile"}):
                print(f'  (cd {tree} && ./gradlew -PorbitWebsite="$site_source" {test}' +
                      (f" {assemble}" if package else "") + ") → app/build/test-results" + (" + outputs/apk" if package else ""))
    if "audio" in jobs:
        print("Independent host · node --test linux-overlay/tests/audio-policy.test.cjs")
    if "linux" in jobs:
        print("Independent host · review module requirements then node --test linux-overlay/tests/*.test.cjs")
    if jobs.keys() & {"linux", "audio"}:
        print("Runtime only when requested/applicable · verify maintained overlay → packaged ASAR → isolated sandboxed Electron.")
    if "contracts" in jobs:
        print("Fixtures · trace tests/ and platform cases for account first, exact file/episode, cancellation, privacy, Resume and playback. Live services need authority.")
        print("  Review applicable cases in python3 -B -m unittest discover -s tests and node --test tests/*.test.cjs")
    if "interface" in jobs:
        print("Isolated runtime · Back closes keyboard first, restore focus/scroll, Select once, volume & hidden controls. Separate injection, touch and physical remote.")
    if "art" in jobs:
        print("Match reference, input, seed and phase. Separate capture, unrecorded timing and device/audio observations.")
    if "unknown" in jobs:
        print("BLOCKED · trace other consumers before dispatch. No site, device, release or live operation authorized by a plan.")


def records(root, canonical):
    missing = [n for n in RULES if not (root/n).is_file()]
    if canonical:
        missing += [n+".md" for n in RECORDS if not (canonical/(n+".md")).is_file()]
        if not (canonical.parent.parent/"AGENTS.md").is_file():
            missing.append("shared AGENTS.md")
    print("Rules and memory ·", "missing "+", ".join(missing) if missing else
          "app + workspace index and records found" if canonical else "app records found, check any parent instructions")
    return not missing


def mirror_check(root, run, report, expected):
    """The sole automated check. One shared private run directory per task, no saved commands."""
    import orbit_inputs

    def stamp():
        head = checkout(root)
        rev, groups = changes(root, head)
        folder = orbit_inputs.verify(root)
        source = identity(root, head, rev, groups, False)
        return hashlib.sha256((source+sha(folder/"inputs.json")).encode()).hexdigest()

    key = stamp()
    if not run:
        print("Mirror candidate", key, "· use check --expect <stamp> --run <private-directory>")
        return 2 if report else 0
    directory = run.resolve(strict=True)
    if root == directory or root in directory.parents or run.is_symlink() or not directory.is_dir():
        raise ValueError("Use a separate private receipt directory outside the checkout.")
    info = directory.stat()
    if info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Receipt directory must be owned by you and private (0700).")
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        receipt = directory/"mirrors.json"
        started = directory/"mirrors.started"
        if not report and expected != key:
            raise ValueError("Stale mirror request. Inspect the new candidate before dispatch.")
        if key != stamp():
            raise ValueError("Candidate changed while waiting. Review the current source.")
        if os.path.lexists(receipt):
            if receipt.is_symlink() or not receipt.is_file() or receipt.stat().st_size > 4096:
                raise ValueError("Invalid receipt.")
            data = json.loads(receipt.read_bytes())
            if (not isinstance(data, dict) or data.get("candidate") != key or data.get("check") != "sync --check"
                    or not started.is_file() or started.is_symlink() or started.read_text() != key):
                raise ValueError("Unrelated or stale evidence. No action dispatched.")
            code = data["exit"]
            if type(code) is not int or not 0 <= code <= 255 or type(data.get("seconds")) not in (float, int):
                raise ValueError("Incomplete receipt.")
            print("Recorded mirror check only", "PASSED" if not code else "FAILED", data["seconds"], "s. No rerun.")
            return code
        if report or os.path.lexists(started) or os.path.lexists(directory/"mirrors.partial"):
            raise ValueError("Missing completed receipt. Check for interruption. No retry.")
        with started.open("x") as f:
            f.write(key)
        t = time.monotonic()
        argv = ["node", "android/scripts/sync-visualizer-core.cjs", ".gradle/orbit-generator", "--check"]
        proc = subprocess.run(argv, cwd=root, env={"PATH": os.environ["PATH"]}, timeout=60,
                              stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        code = proc.returncode if proc.returncode >= 0 else 128-proc.returncode
        data = dict(check="sync --check", candidate=key, exit=code, seconds=round(time.monotonic()-t, 6),
                    utc=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), compiler="verified offline")
        # Never echo untrusted stderr. Include only the reviewed failure class.
        if code:
            data["reason"] = "mirror drift" if b"is out of sync" in proc.stderr else "generator failure"
        temp = directory/"mirrors.partial"
        with temp.open("x") as f:
            json.dump(data, f)
        temp.rename(receipt)
        if stamp() != key:
            raise ValueError("Candidate changed during check. Evidence superseded.")
        print("Mirror check only", "PASSED" if not code else "FAILED", data.get("reason", ""), data["seconds"], "s")
        return code
    finally:
        os.close(fd)



def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("action", choices=["doctor", "plan", "inputs", "deps", "space", "check", "report", "build"], nargs="?", default="doctor")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--records", type=Path)
    parser.add_argument("--base", help="verified ancestor, otherwise HEAD for local edits only")
    parser.add_argument("--changed", action="store_true", help="include actual delta (always included)")
    parser.add_argument("--package", action="store_true", help="plan debug assembly, never install")
    parser.add_argument("--path", action="append", default=[], help="repo-relative intended path, repeat as needed")
    parser.add_argument("--need", action="append", default=[], help="existing directory=additional MiB, aggregated by filesystem")
    parser.add_argument("--run", type=Path, help="separate 0700 receipt directory for mirror check or debug assembly")
    parser.add_argument("--platform", choices=(*NATIVE, "linux"), help="inputs, deps or build target")
    parser.add_argument("--baseline", type=Path, help="verified desktop baseline directory for the private overlay")
    parser.add_argument("--asar", type=Path, help="verified @electron/asar entry module for the private overlay")
    parser.add_argument("--version", help="explicit private overlay version")
    parser.add_argument("--previous", type=Path, help="previous successful build result.json to raise the forecast")
    parser.add_argument("--expect", help="current mirror candidate stamp, never a plan file")
    args = parser.parse_args()
    if args.platform and args.action not in ("inputs", "deps", "build"):
        raise ValueError("--platform is for inputs, deps and build")
    if (args.asar or args.baseline or args.version) and (args.platform != "linux" or args.action != "build"):
        raise ValueError("desktop overlay paths and version apply only to build --platform linux")
    if args.previous and (args.action != "build" or args.platform not in NATIVE):
        raise ValueError("--previous is for build")
    if args.action == "build" and (not args.platform or args.expect):
        raise ValueError("choose --platform android, fire-tv or linux for a private build")
    if args.action in ("check", "report", "build") and (args.path or args.changed or args.base or args.need or args.package):
        raise ValueError("Keep planning separate from verification and assembly.")
    root = args.root.resolve(strict=True)
    head = checkout(root)
    if args.action in ("check", "report"):
        if not records(root, args.records):
            return 2
        return mirror_check(root, args.run, args.action == "report", args.expect)
    if args.action == "build":
        if not records(root, args.records):
            return 2
        if args.platform == "linux":
            import orbit_desktop
            if not (args.baseline and args.asar and args.version):
                raise ValueError("private Linux overlay requires --baseline, --asar and --version")
            return orbit_desktop.build(root, args.run, args.baseline, args.asar, args.version, space)
        import orbit_build
        return orbit_build.build(sys.modules[__name__], root, args.platform, args.run, args.previous)
    if args.action == "inputs":
        if not records(root, args.records):
            return 2
        if args.platform == "linux":
            import orbit_desktop
            return orbit_desktop.main(root)
        import orbit_inputs
        return orbit_inputs.main(root)
    needs = []
    for i, spec in enumerate(args.need):
        name, _, size = spec.rpartition("=")
        if not name or not size.isdecimal():
            raise ValueError("Expected --need DIR=nonnegative_MiB")
        needs.append((f"job{i+1}", Path(name), int(size)*1048576))
    if args.action == "space":
        return 0 if volumes(root, needs) else 2
    if args.action == "deps":
        if args.platform == "linux":
            import orbit_desktop
            site, _, files = orbit_desktop.inputs(root)
            print("Linux overlay compiler only ·", ", ".join(orbit_desktop.TREES))
            if os.path.lexists(root/".gradle/orbit-desktop"):
                orbit_desktop.verify(root)
                print("Installed compiler verified.")
            else:
                print("Not prepared. Use inputs --platform linux.")
            return 0
        from orbit_inputs import inputs
        site, _, _ = inputs(root)
        lock = json.loads((site/"package-lock.json").read_bytes())["packages"]
        print(f"Locked package entries {len(lock)-1}. Local generator subset TypeScript {lock['node_modules/typescript']['version']}.")
        print("Full install for lock changes, CI and releases. Linux overlay also requires esbuild and the release companion.")
        return 0
    ok = records(root, args.records)
    branch = git(root, "branch", "--show-current").decode(errors="replace").strip() or "(detached)"
    print("App root", root.name, "·", json.dumps(branch), "·", head[:12])
    base, groups = changes(root, args.base or "HEAD", head)
    print("Base", base[:12], "(working changes only)" if not args.base else "",
          " ".join(f"{k}={len(v)}" for k,v in groups.items()))
    groups["intended"] = set(args.path)
    paths = set().union(*groups.values())
    jobs = route(paths)
    print("Source stamp", identity(root, head, base, groups, args.package))
    if any(v for k,v in groups.items() if k != "intended"):
        print("Ownership unassigned. Compare with the pre-edit checkpoint. Intended paths do not prove authorship.")
    if not jobs:
        print("No selected changes. Provide --path for intent or --base for a branch diff. No acceptance implied.")
        if args.action == "plan":
            return 2
    if args.action == "plan":
        if args.need:
            ok = volumes(root, needs) and ok
        describe(jobs, args.package)
    else:
        print("Roots ·", ", ".join(SOURCES))
        if jobs.keys() & {"audio", "linux", "mirrors", "android", "fire-tv", "tv-only", "mobile"}:
            if not shutil.which("node") or not subprocess.check_output(["node", "--version"], timeout=8).startswith(b"v24."):
                print("BLOCKED · verify Node 24")
                ok = False
        if "linux" in jobs:
            desktop = root/"linux-release/work/orbit-about-website/.sites-checkout"
            if not (desktop/"node_modules/typescript/package.json").is_file():
                print("BLOCKED · desktop visual tests require Linux's own locked compiler. Independent standalone tests remain available.")
                ok = False
            if args.package:
                print("Check Linux npm source companion, web-legacy lock and @electron/asar separately before isolated packaging.")
        if jobs.keys() & {"android", "fire-tv", "tv-only", "mobile", "mirrors"}:
            import orbit_inputs
            try:
                orbit_inputs.verify(root)
                print("Native generator verified. Use .gradle/orbit-generator")
            except ValueError as e:
                print("Fast setup unavailable ·", str(e), "· run inputs or validate full locked install separately")
                ok = False
            for target in NATIVE:
                if target in jobs or (target == "fire-tv" and jobs.keys() & {"mobile", "tv-only"}):
                    for gap in native(root, target, args.package):
                        print("BLOCKED ·", target, gap)
                        ok = False
        ok = volumes(root, needs) and ok
    if "unknown" in jobs or "variant" in jobs:
        print("Requires manual scope review.")
        ok = False
    return 0 if ok else 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print("BLOCKED ·", str(error) if isinstance(error, ValueError) else type(error).__name__, file=sys.stderr)
        sys.exit(2)
