"""One local debug assembly. No release, test, device or arbitrary task dispatch."""
import collections
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import time
import zipfile

import orbit_inputs
from orbit_inputs import require

MIB = 1 << 20
LIVE_BYTES, LIVE_INODES = 128 * MIB, 129
RECEIPT_BYTES, RECEIPT_INODES = 16 * MIB, 64
START_MEMORY, LIVE_MEMORY = 6144 * MIB, 1024 * MIB
# H103 first debug assemblies, warm dependency store, staged sources excluded.
PEAK = {"android": 942669824, "fire-tv": 940535808}
TARGETS = {
    "android": (":app:assembleDebug", "debug/app-debug.apk", "com.example.orbittv", "arm64-v8a"),
    "fire-tv": (":app:assembleFireTvDebug", "fireTv/debug/app-fireTv-debug.apk", "com.example.orbittv.firetv", "armeabi-v7a"),
}


def budget(target, previous=None):
    peak = PEAK[target]
    if previous:
        require(previous.is_file() and previous.stat().st_size <= 65536, "expected a small build receipt")
        record = json.loads(previous.read_bytes())
        require(record["platform"] == target and record["exit"] == 0 and record.get("sha256")
                and re.fullmatch("[a-f0-9]{64}", record["sha256"]) and type(record["peak_bytes"]) is int and record["peak_bytes"] >= 0,
                "use a successful receipt for this platform")
        peak = max(peak, record["peak_bytes"])
    # 50% for missed transient writes and growth, plus a 256 MiB working reserve.
    return ((3 * peak + 2 * MIB - 1) // (2 * MIB) + 256) * MIB


def cgroup_dirs(member, mountinfo):
    """Map a v2 membership to the visible hierarchy, including its mount root."""
    member = Path(member)
    require(member.is_absolute() and ".." not in member.parts, "unmapped cgroup membership")
    mounts = []
    for line in mountinfo.splitlines():
        if " - cgroup2 " not in line:
            continue
        # Field 4 is the mounted subtree, field 5 its location in this namespace.
        subtree, base = (Path(re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), s))
                         for s in line.split()[3:5])
        if member.is_relative_to(subtree):
            leaf = base / member.relative_to(subtree)
        elif member == Path("/"):
            # A private namespace can expose a delegated subtree as membership "/".
            leaf = base
        else:
            continue
        if leaf.is_dir():
            mounts.append((len(subtree.parts), base, leaf))
    require(mounts, "cannot map the current cgroup to a visible v2 mount")
    _, base, group = min(mounts)
    while True:
        yield group
        if group == base:
            break
        group = group.parent


def resources():
    free = int(next(s for s in Path("/proc/meminfo").read_text().splitlines()
                    if s.startswith("MemAvailable:")).split()[1]) * 1024
    member = next((s[3:] for s in Path("/proc/self/cgroup").read_text().splitlines() if s.startswith("0::")), None)
    if member is None:
        return free
    for group in cgroup_dirs(member, Path("/proc/self/mountinfo").read_text()):
        limits = []
        for key in ("memory.max", "memory.high"):
            try:
                value = (group/key).read_text().strip()
            except FileNotFoundError:
                continue  # A real hierarchy root can lack the memory controller files.
            if value != "max":
                require(value.isdecimal(), "invalid cgroup memory limit")
                limits.append(int(value))
        if limits:
            used = (group/"memory.current").read_text().strip()
            require(used.isdecimal(), "invalid cgroup memory usage")
            free = min(free, max(0, min(limits) - int(used)))
    return free


def has_space(reading, n, count, known=False):
    free, quota, files = reading
    return (free >= n and files >= count and
            (quota >= n if quota is not None else not known))


def check_volume(space, path, n, count):
    free, quota, files = space(path)
    print(f"{path.name} · free={free} quota_remaining={quota if quota is not None else 'unknown'} "
          f"inodes={files} forecast={n} inode_reserve={count}")
    require(has_space((free, quota, files), n, count),
            "build forecast exceeds available blocks, user quota or inodes")
    if quota is None:
        opts = subprocess.check_output(["findmnt", "-T", path, "-no", "FSTYPE,OPTIONS"], text=True, timeout=5)
        require("quota" not in opts and "tmpfs" not in opts, "cannot confirm quota on this volume")
        print("Quota unknown. Filesystem estimate only, check independent limits.")
    return quota is not None


def forecast(dev, root, cache, target, previous, receipt=None, *, watch=None):
    need = budget(target, previous)
    amounts = {}
    if receipt is None:
        print("Preview assumes receipts on the Gradle cache volume. --run checks the actual destination.")
    for path, amount, count in ((root, need, 8192), (cache, 256*MIB, 1024),
                                (receipt or cache, RECEIPT_BYTES, RECEIPT_INODES)):
        key = path.stat().st_dev
        p, n, c = amounts.get(key, (path, 0, 0))
        amounts[key] = (p, n+amount, c+count)
    for device, (path, n, count) in amounts.items():
        # The larger checkout/cache budgets already include working headroom.
        # A standalone receipt needs room to write *and* retain the live reserve.
        n = max(n, LIVE_BYTES + RECEIPT_BYTES)
        count = max(count, LIVE_INODES + RECEIPT_INODES)
        known = check_volume(dev.space, path, n, count)
        if watch is not None:
            watch[device] = (path, n, count, known)
    mem = resources()
    print(f"Memory available={mem} including visible cgroup limits. Forecast is not a reservation.")
    require(mem >= START_MEMORY, "less than 6 GiB available for compilers and output, defer this build")
    return need


def guard(space, watch, starting=False):
    """Revalidate the admission budget before dispatch, then preserve its live reserve."""
    free = {}
    for device, (path, n, count, known) in watch.items():
        require(path.stat().st_dev == device, "build volume changed")
        reading = space(path)
        required = (n, count) if starting else (LIVE_BYTES, LIVE_INODES)
        require(has_space(reading, *required, known), "build stopped due to storage pressure or lost quota")
        free[str(device)] = reading[0]
    memory = resources()
    require(memory >= (START_MEMORY if starting else LIVE_MEMORY), "build stopped due to memory pressure")
    return free, memory


def check_temp(folder):
    require(not os.statvfs(folder).f_flag & os.ST_NOEXEC and os.access(folder, os.W_OK | os.X_OK),
            "Gradle temporary storage must be writable and executable")


@contextlib.contextmanager
def exclusive(folder):
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ValueError("another Orbit assembly owns the checkout or Gradle home") from exc
        yield
    finally:
        os.close(fd)


@contextlib.contextmanager
def cancellation():
    def stop(signum, frame):
        raise KeyboardInterrupt
    old = signal.signal(signal.SIGTERM, stop)
    try:
        yield
    finally:
        signal.signal(signal.SIGTERM, old)


def execute(command, cwd, env, log, sample):
    with log.open("xb") as out:
        p = subprocess.Popen(command, cwd=cwd, env=env, stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            while True:
                try:
                    code = p.wait(timeout=1)
                    if code == 0:
                        sample()
                    return code if code >= 0 else 128-code
                except subprocess.TimeoutExpired:
                    sample()
        except BaseException:
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGINT)
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGTERM)
                    try:
                        p.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        os.killpg(p.pid, signal.SIGKILL)
                        p.wait(timeout=5)
            raise


def outcomes(log, task, success):
    statuses = collections.Counter()
    matched = finished = False
    with log.open(errors="replace") as output:
        for line in output:
            match = re.fullmatch(r"> Task (:\S+)(?: ([A-Z-]+))?", line.strip())
            if match:
                label = match.group(2) or "EXECUTED"
                statuses[label] += 1
                if match.group(1) == task:
                    matched = label in ("EXECUTED", "UP-TO-DATE", "FROM-CACHE")
            if line.startswith("BUILD SUCCESSFUL"):
                finished = True
    require(not success or (finished and matched and not statuses["FAILED"]), "missing successful assembly evidence")
    return dict(statuses)


def payload(dev, root, target, apk):
    abi = TARGETS[target][3]
    manifest = json.loads((root/"native-inputs.json").read_text())["platforms"][target]
    pins = {"lib/"+name: spec["sha256"] for name, spec in manifest.items() if name.startswith(abi+"/")}
    require(bool(pins), "missing ABI pins")
    pins["res/raw/orbit_ytdlp"] = "e8665ed64d6b9172773e812f891fb707a0cb1ee8d9ef4fc1acb00cabee4c5256"
    pins["assets/visuals/dimension-scenes.glsl"] = dev.sha(root/"shared-app-inputs/public/visuals/dimension-scenes.glsl")
    try:
        with zipfile.ZipFile(apk) as z:
            require(len(set(z.namelist())) == len(z.namelist()), "duplicate package members")
            for name, expected in pins.items():
                with z.open(name) as member:
                    require(hashlib.file_digest(member, "sha256").hexdigest() == expected,
                            "APK native, shader or downloader input mismatch")
    except (zipfile.BadZipFile, KeyError) as exc:
        raise ValueError("invalid package or missing verified input") from exc
    return len(pins)


def apk_receipt(dev, root, target, bt):
    _, relative, pkg, abi = TARGETS[target]
    apk = root/target/"app/build/outputs/apk"/relative
    require(apk.resolve() == apk and apk.is_file(), "missing or linked package")
    def read(*args):
        return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=60)
    badging = read(bt/"aapt2", "dump", "badging", apk)
    certs = re.findall(r"certificate SHA-256 digest: ([a-f0-9]{64})",
                       read(bt/"apksigner", "verify", "--print-certs", apk))
    require(badging.startswith(f"package: name='{pkg}' ") and f"native-code: '{abi}'" in badging.splitlines()
            and len(certs) == 1, "unexpected APK identity, architecture or signer count")
    return dict(matched_inputs=payload(dev, root, target, apk), file=apk.name, package=badging.splitlines()[0], abi=abi, certificate=certs[0],
                bytes=apk.stat().st_size, sha256=dev.sha(apk))


def build(dev, root, target, run, previous):
    cache = Path(os.getenv("GRADLE_USER_HOME") or Path.home()/".gradle").resolve(strict=True)
    project = root/target
    temp = root/".gradle/orbit-build-tmp"
    require(not any(ch.isspace() for ch in str(temp)), "select a worktree without whitespace for Gradle JVM arguments")
    with exclusive(cache), exclusive(root):
        watch = {}
        estimated = forecast(dev, root, cache, target, previous, run, watch=watch)
        problems = dev.native(root, target, True)
        require(not problems, ", ".join(problems))
        generator = orbit_inputs.verify(root)
        for f in (project, project/"app", project/"app/build", project/"build", project/".gradle", temp):
            require(f.resolve() == f and (f if f.exists() else f.parent).stat().st_dev == root.stat().st_dev,
                    "unexpected links or split output volumes, inspect manually")
        dist = cache/"wrapper/dists/gradle-9.6.0-bin/42k10rwplmzkhuboz9kdazi7s"
        require((dist/"gradle-9.6.0-bin.zip.ok").is_file() and (dist/"gradle-9.6.0/bin/gradle").is_file()
                and any((cache/"caches/modules-2/files-2.1/com.android.tools.build/gradle/9.5.2").glob("*/gradle-9.5.2.jar")),
                "prepare the verified local wrapper distribution and Android plugin first")
        bt = Path(os.getenv("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"])/"build-tools/36.0.0"
        require(all(os.access(bt/tool, os.X_OK) for tool in ("aapt2", "apksigner")), "missing APK inspection tools")
        debug_home = Path(os.environ.get("ANDROID_USER_HOME") or Path.home()/".android")
        require((debug_home/"debug.keystore").is_file(), "verify the existing local debug identity first")
        check_temp(temp if temp.exists() else temp.parent)
        if run is None:
            print("Preview only. Pass --run with a fresh private directory for one offline debug assembly.")
            return 0
        run = run.absolute()
        require(run.resolve(strict=True) == run and run != root and root not in run.parents
                and run.stat().st_uid == os.getuid() and not run.stat().st_mode & 0o077 and not any(run.iterdir()),
                "use a new, empty, private receipt directory outside the checkout")
        temp.mkdir(mode=0o700, exist_ok=True)
        require(temp.is_dir() and temp.stat().st_uid == os.getuid() and not temp.stat().st_mode & 0o077,
                "temporary directory must be private")
        check_temp(temp)
        args = ["./gradlew", "--offline", "--daemon", "--max-workers=2", "--console=plain", "--profile",
                "-Pkotlin.compiler.execution.strategy=daemon", "-Pkotlin.incremental=true", "-Dorg.gradle.daemon.idletimeout=480000",
                f"-Dorg.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8 -Djava.io.tmpdir={temp}",
                f"-PorbitWebsite={generator}"]
        if target == "android":
            args.append("-PorbitAbi=arm64-v8a")
        args.append(TARGETS[target][0])
        env = dict(os.environ, TMPDIR=str(temp), GRADLE_OPTS=f"-Djava.io.tmpdir={temp}",
                   GRADLE_USER_HOME=str(cache))
        def stamp():
            head = dev.checkout(root)
            rev, groups = dev.changes(root, head)
            return dev.identity(root, head, rev, groups, True)
        data = dict(platform=target, source=stamp(), task=args[-1], forecast=estimated,
                    driver=dev.sha(Path(__file__)), head=dev.checkout(root),
                    utc=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), peak_bytes=0)
        # Pin all mounts again after tool, input and signature prerequisites.
        data["free_min"], data["memory_start"] = guard(dev.space, watch, starting=True)
        data["memory_min"] = data["memory_start"]
        data["volume_forecasts"] = {str(k): [n, count] for k, (_, n, count, _) in watch.items()}
        root_key = str(root.stat().st_dev)
        initial = data["free_min"][root_key]
        with (run/"started.json").open("x") as file:
            json.dump(data, file)

        def sample():
            available, memory = guard(dev.space, watch)
            data["memory_min"] = min(data["memory_min"], memory)
            for device, free in available.items():
                data["free_min"][device] = min(data["free_min"][device], free)
            data["peak_bytes"] = max(data["peak_bytes"], initial - available[root_key])

        start = time.monotonic()
        log = run/"gradle.log"
        data["exit"] = 2
        try:
            with cancellation():
                code = execute(args, project, env, log, sample)
            data["assembly_seconds"] = round(time.monotonic()-start, 3)
            data["outcomes"] = outcomes(log, args[-1], code == 0)
            if code == 0:
                require(data["outcomes"] and stamp() == data["source"], "missing tasks or changed checkout during build")
                data.update(apk_receipt(dev, root, target, bt))
            data["exit"] = code
        except KeyboardInterrupt:
            data["exit"] = 130
            return 130
        finally:
            data["seconds"] = round(time.monotonic()-start, 3)
            with (run/"result.partial").open("x") as file:
                json.dump(data, file, indent=2)
            (run/"result.partial").rename(run/"result.json")
            print(target, args[-1], "exit", data["exit"], data["seconds"], "s ·", data.get("sha256", "see private receipt"))
        return code
