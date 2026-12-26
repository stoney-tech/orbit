"""One local workflow pass. All mutations of fixtures are confined to fresh temporary trees."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import orbit_inputs

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT/"scripts/orbit-dev.py"
spec = importlib.util.spec_from_file_location("orbit_dev", TOOL)
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)


class Workflow(unittest.TestCase):
    def plan(self, *names):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            dev.describe(dev.route(names), False)
        return out.getvalue()

    def test_01_docs(self):
        self.assertEqual(set(dev.route(["docs/performance/DEVELOPMENT_MEMORY.md", "README.md"])), {"docs"})
        self.assertNotIn("gradlew", self.plan("AGENTS.md"))

    def test_02_linux(self):
        text = self.plan("linux-overlay/audio-policy.cjs")
        self.assertIn("audio-policy.test.cjs", text)
        self.assertIn("ASAR", text)
        self.assertNotIn("gradlew", text)

    def test_03_mobile(self):
        p = self.plan("android/app/src/main/res/values/colors.xml")
        self.assertIn(":app:testDebugUnitTest", p)
        self.assertNotIn("fire-tv", p)
        self.assertNotIn("deploy", p)

    def test_04_tv(self):
        p = self.plan("fire-tv/app/src/main/java/com/example/orbittv/MainActivity.kt",
                      "fire-tv/app/src/fireTv/res/layout/search.xml")
        self.assertEqual(p.count("gradlew"), 1)
        for clue in ("testMobileDebugUnitTest", "testFireTvDebugUnitTest", "physical remote", "injection", "keyboard"):
            self.assertIn(clue, p)
        self.assertNotIn("testMobile", self.plan("fire-tv/app/src/fireTv/res/layout/search.xml"))

    def test_05_drift(self):
        routes = dev.route(["shared-app-inputs/app/oscilloscope-core.ts"])
        self.assertTrue({"android", "fire-tv", "linux", "mirrors"} <= routes.keys())
        # Exercise the real guard against a deliberately stale disposable Linux copy.
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            script = root/"android/scripts/sync-visualizer-core.cjs"
            script.parent.mkdir(parents=True)
            shutil.copyfile(ROOT/script.relative_to(root), script)
            stale = root/"linux-release/work/orbit-about-website/.sites-checkout/app/falling-lines-core.ts"
            stale.parent.mkdir(parents=True)
            stale.write_text("stale")
            r = subprocess.run(["node", script, orbit_inputs.verify(ROOT), "--check"], cwd=root, capture_output=True, timeout=10)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn(b"falling-lines-core.ts is out of sync", r.stderr)
            self.assertEqual(stale.read_text(), "stale")

    def test_06_providers(self):
        p = self.plan("shared-app-inputs/lib/torbox-python/norbits_torbox.py")
        for word in ("account first", "exact file/episode", "privacy", "cancellation", "Resume", "authority", "playback"):
            self.assertIn(word, p)

    def test_07_deps(self):
        for name in ("fire-tv/gradle/wrapper/gradle-wrapper.jar", "android/build.gradle.kts",
                     "native-inputs.json", "shared-app-inputs/package-lock.json", "android/scripts/generate-website-xbox.cjs"):
            self.assertIn("setup", dev.route([name]), name)
        self.assertTrue({"android", "fire-tv", "mirrors"} <= dev.route(["shared-app-inputs/package-lock.json"]).keys())

    def fixture(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)/"app"
        root.mkdir()
        for name in dev.SOURCES:
            (root/name).mkdir()
        for name in (*dev.RULES, "fire-tv/old name.kt", "delete-me", "android/edit", "linux-overlay/audio-policy.cjs"):
            f = root/name
            f.parent.mkdir(exist_ok=True, parents=True)
            f.write_text("initial")
        dev.git(root, "init", "-q")
        dev.git(root, "add", ".")
        dev.git(root, "-c", "user.name=fixture", "-c", "user.email=local@example.invalid",
                "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "base")
        return root

    def test_08_dirty(self):
        root = self.fixture()
        dev.git(root, "mv", "fire-tv/old name.kt", "renamed.md")
        (root/"delete-me").unlink()
        (root/"android/edit").write_text("staged")
        dev.git(root, "add", "android/edit")
        (root/"android/edit").write_text("uncommitted")
        (root/"-new file\nname").write_text("mine")
        def saved():
            return {p.relative_to(root): p.read_bytes() for p in root.rglob("*") if p.is_file() and
                    (".git" not in p.parts or p.name == "index")}
        before = saved()
        _, groups = dev.changes(root, "HEAD")
        self.assertEqual(groups["index"], {"fire-tv/old name.kt", "renamed.md", "android/edit"})
        self.assertEqual(groups["working"], {"delete-me", "android/edit"})
        self.assertEqual(groups["untracked"], {"-new file\nname"})
        self.assertIn("fire-tv", dev.route(set.union(*groups.values())))
        self.assertEqual(saved(), before)

    def test_09_missing(self):
        with tempfile.TemporaryDirectory() as p, self.assertRaisesRegex(ValueError, "manifest"):
            dev.checkout(Path(p))
        with self.assertRaises(ValueError):
            dev.changes(self.fixture(), "absent-ref")

    def test_10_unknown(self):
        self.assertTrue({"unknown", "linux", "fire-tv", "android"} <= dev.route(["mystery.conf"]).keys())
        with self.assertRaisesRegex(ValueError, "Git diff failed"):
            dev.git(self.fixture(), "diff", "--definitely-invalid")
        with self.assertRaises(ValueError):
            dev.route(["../elsewhere"])

    def test_11_identity(self):
        root = self.fixture()
        def stamp():
            rev, files = dev.changes(root, "HEAD")
            return dev.identity(root, rev, rev, files, False)
        one = stamp()
        self.assertEqual(one, stamp())
        (root/"android/edit").write_text("changed")
        two = stamp()
        (root/"fixture.flac").write_bytes(b"synthetic")
        self.assertEqual(len({one, two, stamp()}), 3)
        source = orbit_inputs.verify(ROOT)
        with tempfile.TemporaryDirectory() as p:
            clone = Path(p)/"native"
            shutil.copytree(source, clone, symlinks=True)
            site, _, files = orbit_inputs.inputs(ROOT)
            orbit_inputs.check(clone, site, files)
            for item in ["npm", "runtime", "flags"]:
                stale = json.loads(json.dumps(files))
                stale["inputs.json"][item] = "changed"
                with self.assertRaises(ValueError):
                    orbit_inputs.check(clone, site, stale)
            (clone/"node_modules/typescript/lib/typescript.js").write_text("damaged")
            with self.assertRaises(ValueError):
                orbit_inputs.check(clone, site, files)

    def dispatch(self, code):
        root = self.fixture()
        run = root.parent/"one-run"
        run.mkdir(mode=0o700)
        temp = root.parent/"setup"
        temp.mkdir()
        (temp/"inputs.json").write_text("{}")
        fake = temp/"node"
        fake.write_text('#!/bin/sh\npwd >> ../invocations\nexit '+str(code)+'\n')
        fake.chmod(0o700)
        for patch in [mock.patch.object(orbit_inputs, "verify", return_value=temp),
                      mock.patch.dict(os.environ, PATH=str(temp)+os.pathsep+os.environ["PATH"])]:
            patch.start()
            self.addCleanup(patch.stop)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            dev.mirror_check(root, None, False, None)
        key = out.getvalue().split()[2]
        return root, run, key

    def test_12_duplicate(self):
        root, run, key = self.dispatch(0)
        for _ in range(2):
            self.assertEqual(dev.mirror_check(root, run, False, key), 0)
        self.assertEqual((root.parent/"invocations").read_text().splitlines(), [str(root)])
        (root/"android/edit").write_text("changed")
        with self.assertRaises(ValueError):
            dev.mirror_check(root, run, True, None)

    def test_13_absent(self):
        root = self.fixture()
        with mock.patch.dict(os.environ, ANDROID_HOME=str(root/"absent-sdk")):
            missing = dev.native(root, "android", False)
        self.assertTrue(any("android-37" in p for p in missing))
        self.assertTrue(any("yt-dlp" in p for p in missing))
        shutil.copy(ROOT/"native-inputs.json", root)
        with mock.patch.dict(os.environ, ANDROID_HOME=str(root/"absent-sdk")):
            self.assertTrue(any("mpv" in p for p in dev.native(root, "fire-tv", True)))
        with mock.patch.object(dev, "space", return_value=(16000, 12000, 200)), contextlib.redirect_stdout(io.StringIO()):
            self.assertFalse(dev.volumes(root, [("A", root, 7000), ("B", root, 6000)]))
            self.assertTrue(dev.volumes(root, [("A", root, 7000)]))
        self.assertIn("audio-policy.test", self.plan("linux-overlay/audio-policy.cjs"))

    def test_14_failure(self):
        root, run, key = self.dispatch(23)
        for report in (False, True, False):
            self.assertEqual(dev.mirror_check(root, run, report, key), 23)
        self.assertEqual((root.parent/"invocations").read_text().splitlines(), [str(root)])
        self.assertEqual(json.loads((run/"mirrors.json").read_text())["exit"], 23)

    def test_15_privacy(self):
        root, run, key = self.dispatch(0)
        (run/"mirrors.json").write_text('{"command":"SYNTHETIC_IDENTIFIER"}')
        with self.assertRaises(ValueError):
            dev.mirror_check(root, run, False, key)
        self.assertFalse((root.parent/"invocations").exists())
        name = "-$(touch SYNTHETIC_IDENTIFIER)"
        (root/name).write_text("SYNTHETIC_IDENTIFIER")
        r = subprocess.run([sys.executable, "-B", TOOL, "plan", "--path="+name],
                           cwd=root, capture_output=True, timeout=10)
        self.assertEqual(r.returncode, 2)
        self.assertNotIn(b"SYNTHETIC_IDENTIFIER", r.stdout+r.stderr)
        self.assertFalse((root/"SYNTHETIC_IDENTIFIER").exists())

    def test_16_fresh(self):
        root = self.fixture()
        r = subprocess.run([sys.executable, "-B", TOOL, "plan", "--path", "fire-tv/app/src/main/java/Search.kt"],
                           cwd=root, env={"PATH":os.defpath}, capture_output=True, timeout=10)
        self.assertEqual(r.returncode, 0)
        for clue in (b"app records found", b"testMobileDebugUnitTest", b"testFireTvDebugUnitTest", b"physical remote"):
            self.assertIn(clue, r.stdout)

    def test_17_hidden_consumer(self):
        # A tiny fixture with a dynamic build-only import. This tests a reviewed decision,
        # not a general unused-package scanner.
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ("build-tool", "unused"):
                p = root/name
                p.mkdir()
                (p/"package.json").write_text(json.dumps({"name":name,"version":"1.0.0","main":"index.js"}))
                (p/"index.js").write_text("module.exports = 42")
            (root/"build.mjs").write_text("const name='build-tool'; if((await import(name)).default!==42)process.exit(1)")
            deps = {n:"file:./"+n for n in ("build-tool","unused")}
            (root/"package.json").write_text(json.dumps({"name":"fixture","version":"1.0.0","devDependencies":deps}))
            def npm(*command):
                subprocess.run(["npm", *command, "--ignore-scripts", "--offline", "--no-audit", "--no-fund"], cwd=root,
                               check=True, capture_output=True, env={"PATH":os.environ["PATH"],"HOME":folder}, timeout=15)
            npm("install", "--package-lock-only")
            consumers = {n for n in deps if n in (root/"build.mjs").read_text()}
            self.assertEqual(deps.keys()-consumers, {"unused"})
            npm("uninstall", "--package-lock-only", "unused")
            npm("ci")
            lock = json.loads((root/"package-lock.json").read_text())
            self.assertEqual(set(lock["packages"][""]["devDependencies"]), {"build-tool"})
            self.assertFalse((root/"node_modules/unused").exists())
            subprocess.run(["node","build.mjs"], cwd=root, check=True, timeout=10)
            before = dev.sha(root/"node_modules/build-tool/index.js")
            with self.assertRaises(ValueError):
                orbit_inputs.verify(root)
            self.assertEqual(dev.sha(root/"node_modules/build-tool/index.js"), before)


if __name__ == "__main__":
    unittest.main()
