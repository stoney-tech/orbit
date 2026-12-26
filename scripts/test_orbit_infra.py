"""Synthetic failure cases for Orbit's local developer tools. No actual Gradle or network calls."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import orbit_build as b
import orbit_desktop as desktop

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("orbit_local", ROOT/"scripts/orbit-dev.py")
dev = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(dev)


class Infrastructure(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        self.log = self.root/"log"
        self.task = b.TARGETS["android"][0]

    def test_plan_tooling_only(self):
        names = ["scripts/" + n + ".py" for n in ("orbit_build", "orbit_desktop", "test_orbit_infra")]
        self.assertEqual(set(dev.route(names)), {"workflow"})

    def test_target_and_root(self):
        self.assertEqual(b.TARGETS["fire-tv"][0], ":app:assembleFireTvDebug")
        self.assertEqual(b.TARGETS["android"][-1], "arm64-v8a")
        with self.assertRaises(ValueError):
            dev.checkout(self.root)
        self.assertEqual(dev.checkout(ROOT), dev.git(ROOT, "rev-parse", "HEAD").decode().strip())

    def test_expected_pressure_floor(self):
        self.assertEqual(b.budget("android"), 1605*b.MIB)
        self.assertGreater(b.budget("fire-tv"), b.PEAK["fire-tv"])

    def test_successful_history_can_only_raise_floor(self):
        for peak in (1, 3000*b.MIB):
            self.log.write_text(json.dumps(dict(platform="android", exit=0, sha256="a"*64, peak_bytes=peak)))
            self.assertEqual(b.budget("android", self.log), max(b.budget("android"), (256+peak*3//2//b.MIB)*b.MIB))
            with self.assertRaises(ValueError):
                b.budget("fire-tv", self.log)
        self.log.write_text(json.dumps(dict(platform="android", exit=23, peak_bytes=99999999)))
        with self.assertRaises(ValueError):
            b.budget("android", self.log)

    def forecast(self, free=5000*b.MIB, cap=5000*b.MIB, files=100000, mem=8000*b.MIB):
        with mock.patch.object(dev, "space", return_value=(free, cap, files)), \
                mock.patch.object(b, "resources", return_value=mem), contextlib.redirect_stdout(io.StringIO()):
            return b.forecast(dev, self.root, self.root, "android", None)

    def test_sum_same_mount(self):
        with self.assertRaises(ValueError):
            self.forecast(free=b.budget("android")+256*b.MIB)

    def test_quota_and_inode_fail_closed(self):
        with self.assertRaises(ValueError):
            self.forecast(cap=2)
        with self.assertRaises(ValueError):
            self.forecast(files=300)

    def test_unknown_quota(self):
        with mock.patch.object(subprocess, "check_output", return_value="tmpfs rw,usrquota"):
            with self.assertRaises(ValueError):
                self.forecast(cap=None)

    def test_memory_and_headroom(self):
        self.assertEqual(self.forecast(), b.budget("android"))
        with self.assertRaises(ValueError):
            self.forecast(mem=3*1024*b.MIB)

    @contextlib.contextmanager
    def hierarchy(self, member="/", subtree="/"):
        """A delegated cgroup tree with its mount point below a tighter fake parent."""
        mount = self.root / "delegated space"
        mount.mkdir(exist_ok=True)
        escaped = str(mount).replace(" ", r"\040")
        files = {
            "/proc/meminfo": "MemAvailable: 8388608 kB\n",
            "/proc/self/cgroup": f"0::{member}\n",
            "/proc/self/mountinfo": f"36 28 0:30 {subtree} {escaped} rw - cgroup2 cgroup2 rw\n",
        }
        read = Path.read_text

        def read_fixture(path, *args, **kwargs):
            if str(path) in files:
                return files[str(path)]
            return read(path, *args, **kwargs)
        with mock.patch.object(Path, "read_text", read_fixture):
            yield mount

    def limit(self, folder, maximum="max", current=0, high="max"):
        folder.mkdir(exist_ok=True, parents=True)
        for name, value in (("max", maximum), ("current", current), ("high", high)):
            (folder/("memory."+name)).write_text(str(value))

    def reject_before_gradle(self, space, receipt, reason):
        cache = self.root / "cache"
        cache.mkdir()
        with mock.patch.dict(os.environ, GRADLE_USER_HOME=str(cache)), \
                mock.patch.object(dev, "space", side_effect=space), \
                mock.patch.object(dev, "native") as native, mock.patch.object(b, "execute") as execute, \
                contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(ValueError, reason):
            b.build(dev, self.root, "fire-tv", receipt, None)
        native.assert_not_called()
        execute.assert_not_called()

    def test_cgroup_root_blocks_before_gradle(self):
        gib = 1024*b.MIB
        with self.hierarchy() as mount:
            self.limit(mount, 2*gib, gib)
            self.assertEqual(b.resources(), gib)
            self.reject_before_gradle(lambda path: (8*gib, 8*gib, 10000), self.root, "6 GiB")

    def test_mount_parent_and_sibling_usage(self):
        gib = 1024*b.MIB
        with self.hierarchy("/delegation/tenant/job", "/delegation") as mount:
            self.limit(self.root, 1)  # Above the visible mount, never charged.
            self.limit(mount, 9*gib, 5*gib)
            self.limit(mount/"tenant", current=4*gib, high=7*gib)
            self.limit(mount/"tenant/job", 12*gib, gib)
            self.assertEqual(b.resources(), 3*gib)
            self.limit(mount, 6*gib, 5*gib)
            self.assertEqual(b.resources(), gib)
            self.limit(mount, 4*gib, 5*gib)
            self.assertEqual(b.resources(), 0)

    def test_namespaced_root_and_host_cap(self):
        gib = 1024*b.MIB
        with self.hierarchy("/", "/tenant/partition") as mount:
            self.assertEqual(b.resources(), 8*gib)
            self.limit(mount, 12*gib, gib)
            self.assertEqual(b.resources(), 8*gib)
            self.limit(mount, current=gib, high=3*gib)
            self.assertEqual(b.resources(), 2*gib)

    def test_broken_or_unmapped_cgroup_fails_closed(self):
        with self.hierarchy() as mount:
            self.limit(mount, "invalid")
            with self.assertRaises(ValueError):
                b.resources()
            self.limit(mount, 4096)
            (mount/"memory.current").unlink()
            with self.assertRaises(FileNotFoundError):
                b.resources()
        for path in ("/../escape", "/not-present", "relative"):
            with self.hierarchy(path), self.assertRaises(ValueError):
                b.resources()

    def separate_receipt(self):
        receipt = mock.Mock()
        receipt.name = "receipts"
        receipt.stat.return_value.st_dev = self.root.stat().st_dev + 1
        return receipt

    def test_receipt_blocks_before_gradle(self):
        dest = self.separate_receipt()
        def space(path):
            return (64*b.MIB, None, 100) if path is dest else (8000*b.MIB, 8000*b.MIB, 10000)
        with mock.patch.object(b, "resources", return_value=8192*b.MIB):
            self.reject_before_gradle(space, dest, "forecast")

    def test_separate_receipt_write_budget_and_reserve(self):
        dest = self.separate_receipt()
        def space(path):
            return sample if path is dest else (8000*b.MIB, 8000*b.MIB, 10000)
        adequate = (144*b.MIB, 144*b.MIB, 193)
        with mock.patch.object(dev, "space", side_effect=space), \
                mock.patch.object(b, "resources", return_value=6144*b.MIB), contextlib.redirect_stdout(io.StringIO()):
            for index in range(3):
                sample = list(adequate)
                sample[index] -= 1
                with self.subTest(index=index), self.assertRaisesRegex(ValueError, "forecast"):
                    b.forecast(dev, self.root, self.root, "android", None, dest)
            sample = adequate
            watch = {}
            b.forecast(dev, self.root, self.root, "android", None, dest, watch=watch)
            self.assertEqual(len(watch), 2)
            b.guard(space, watch, starting=True)
            sample = (128*b.MIB, 128*b.MIB, 129)
            with self.assertRaisesRegex(ValueError, "storage pressure"):
                b.guard(space, watch, starting=True)
            b.guard(space, watch)
            for sample in [(128*b.MIB-1, 128*b.MIB, 129), (128*b.MIB, 128*b.MIB-1, 129),
                           (128*b.MIB, 128*b.MIB, 128), (128*b.MIB, None, 129)]:
                with self.subTest(sample=sample), self.assertRaisesRegex(ValueError, "storage pressure"):
                    b.guard(space, watch)

    def test_receipt_colocation_does_not_double_count(self):
        n = b.budget("android")+272*b.MIB
        with mock.patch.object(dev, "space", return_value=(n, n, 9280)), \
                mock.patch.object(b, "resources", return_value=6144*b.MIB), contextlib.redirect_stdout(io.StringIO()):
            watch = {}
            b.forecast(dev, self.root, self.root, "android", None, self.root, watch=watch)
            self.assertEqual(list(watch.values()), [(self.root, n, 9280, True)])

    def test_dispatch_rechecks_memory_and_volume_identity(self):
        device = self.root.stat().st_dev
        plan = {device: (self.root, 200*b.MIB, 200, False)}
        def space(path):
            return (210*b.MIB, None, 200)
        with mock.patch.object(b, "resources", return_value=1024*b.MIB):
            with self.assertRaisesRegex(ValueError, "memory pressure"):
                b.guard(space, plan, starting=True)
            b.guard(space, plan)
        with mock.patch.object(b, "resources", return_value=1024*b.MIB-1), self.assertRaises(ValueError):
            b.guard(space, plan)
        with self.assertRaisesRegex(ValueError, "volume changed"):
            b.guard(space, {device+1: plan[device]})

    def test_noexec_and_unwritable_temporary_storage(self):
        with mock.patch.object(os, "statvfs") as fs, mock.patch.object(os, "access") as access:
            fs.return_value.f_flag = os.ST_NOEXEC
            access.return_value = True
            with self.assertRaisesRegex(ValueError, "executable"):
                b.check_temp(self.root)
            fs.return_value.f_flag = 0
            access.return_value = False
            with self.assertRaisesRegex(ValueError, "writable"):
                b.check_temp(self.root)
            access.return_value = True
            b.check_temp(self.root)

    def test_concurrent_use(self):
        with b.exclusive(self.root):
            with self.assertRaises(ValueError), b.exclusive(self.root):
                self.fail("second process entered")
        with b.exclusive(self.root):
            self.assertFalse(self.log.exists())

    def test_child_exit_wins_over_sampling_failure(self):
        cmd = [sys.executable, "-c", "print('synthetic');raise SystemExit(23)"]
        code = b.execute(cmd, self.root, {}, self.log, lambda: self.fail("exit overwritten"))
        self.assertEqual(code, 23)
        self.assertEqual(self.log.read_text().strip(), "synthetic")
        with self.assertRaises(FileExistsError):
            b.execute(cmd, self.root, {}, self.log, lambda: None)

    def test_signal_forwarding(self):
        old = signal.getsignal(signal.SIGTERM)
        # Throw TERM at the fixture supervisor only, inside its cancellation context.
        cmd = [sys.executable, "-c", "import time;time.sleep(30)"]
        with self.assertRaises(KeyboardInterrupt), b.cancellation():
            b.execute(cmd, self.root, {}, self.log, lambda: os.kill(os.getpid(), signal.SIGTERM))
        self.assertEqual(signal.getsignal(signal.SIGTERM), old)

    def test_no_false_assembly_from_stale_apk(self):
        for text in ("BUILD SUCCESSFUL in 1s", "> Task :app:assembleDebug", "> Task :app:assembleDebug SKIPPED\nBUILD SUCCESSFUL"):
            self.log.write_text(text)
            with self.assertRaises(ValueError):
                b.outcomes(self.log, self.task, True)
        self.log.write_text("> Task :app:assembleDebug UP-TO-DATE\n> Task :app:other FROM-CACHE\nBUILD SUCCESSFUL in 1s")
        self.assertEqual(b.outcomes(self.log, self.task, True), {"UP-TO-DATE":1,"FROM-CACHE":1})

    def test_desktop_stale_and_missing_projection(self):
        with self.assertRaises(ValueError):
            desktop.verify(self.root)
        stale = self.root/"shared-app-inputs/.npmrc"
        stale.parent.mkdir()
        stale.write_text("offline=true")
        with self.assertRaisesRegex(ValueError, "changed or missing"):
            desktop.inputs(self.root)
        self.assertEqual(stale.read_text(), "offline=true")

    def test_changed_esbuild_entry(self):
        site, _, files = desktop.inputs(ROOT)
        d = self.root/"projection"
        d.mkdir(mode=0o700)
        for key, value in files.items():
            (d/key).write_text(json.dumps(value))
        for name in desktop.VIEWS:
            (d/name).symlink_to(site/name)
        modules = d/"node_modules"
        (modules/".bin").mkdir(parents=True)
        (modules/"@esbuild/linux-x64").mkdir(parents=True)
        for n in ("esbuild", "typescript"):
            (modules/n).mkdir()
        (modules/".package-lock.json").write_text("{}")
        for name in ("tsc", "tsserver"):
            (modules/".bin"/name).symlink_to("../typescript/bin/"+name)
        (modules/".bin/esbuild").symlink_to("../untrusted")
        with self.assertRaisesRegex(ValueError, "wrong compiler executable"):
            desktop.check(d, site, files)

    def test_reject_partial_source_conflicts(self):
        with mock.patch.object(dev,"git",return_value=b"UU scripts/unfinished.py\0"):
            with self.assertRaisesRegex(ValueError,"Unresolved"):
                dev.changes(self.root, "HEAD", "a"*40)


if __name__ == "__main__":
    unittest.main()
