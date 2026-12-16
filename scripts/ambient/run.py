"""Run after staging yt-dlp and shared-app-inputs as in BUILDING.md.
python3 scripts/ambient/run.py --baseline b6cc250
python3 scripts/ambient/run.py
Uses disposable app copies so no test hooks or Robolectric dependencies ship.
"""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

here = Path(__file__).resolve().parent
root = here.parents[1]
package = Path('com/example/orbittv')


def prepare(app, tv):
    src = app / 'src/main/java' / package
    view = src / 'OrbitMotionView.kt'
    view.write_text(view.read_text().replace('internal class OrbitMotionView(', 'internal open class OrbitMotionView('))
    activity = (src / 'MainActivity.kt').read_text()
    listener, = [line.strip() for line in activity.splitlines() if 'setOnScrollChangeListener' in line and 'motion.' in line]
    template = (here / 'AmbientHarness.kt').read_text()
    test = template.replace('TV_VARIANT', str(tv).lower()).replace('HOME_LISTENER', listener)
    test = test.replace('TV_SETUP', 'tvBackgroundStyle = TvAmbientStyle.AURORA' if tv else '')
    test = test.replace('STATIC_SETUP', 'probe.tvBackgroundStyle = TvAmbientStyle.STATIC_GRADIENT' if tv else 'probe.backgroundEnabled = false')
    (app / 'src/test/java' / package / 'AmbientHarness.kt').write_text(test)


def run(folder, platform, baseline, cost, budgets_only=False):
    project = folder / platform
    if baseline:
        archive = subprocess.check_output(['git','archive',baseline,platform], cwd=root)
        subprocess.run(['tar','-x','-C',folder], input=archive, check=True)
        shutil.copytree(root / platform / 'app/src/main/res/raw', project / 'app/src/main/res/raw', dirs_exist_ok=True)
    else:
        shutil.copytree(root / platform, project, ignore=shutil.ignore_patterns('build','.gradle','.kotlin'))
    tv = platform == 'fire-tv'
    tests = []
    if budgets_only or (cost and not baseline):
        shutil.copy(here / 'RenderBudgetTest.kt', project / 'app/src/test/java' / package)
        tests += ['--tests', '*.RenderBudgetTest']
    if not budgets_only:
        tests += prepare_harnesses(project, tv, cost)
    with (project / 'app/build.gradle.kts').open('a') as build:
        build.write("""
dependencies { testImplementation("org.robolectric:robolectric:4.16.1") }
tasks.withType<Test>().configureEach {
    systemProperty("ambient.check", System.getenv("AMBIENT_CHECK"))
    systemProperty("robolectric.dependency.dir", System.getenv("AMBIENT_SDK"))
    systemProperty("robolectric.offline", "true")
    testLogging { showStandardStreams = true; exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
""")
    tasks = ['testFireTvDebugUnitTest'] if tv else ['testDebugUnitTest']
    if tv and budgets_only:
        tasks.append('testMobileDebugUnitTest')
    subprocess.run(['./gradlew','--continue','--no-configuration-cache',f'-PorbitWebsite={root}/shared-app-inputs',
                    *[arg for task in tasks for arg in (f':app:{task}', *tests)]], cwd=project, check=True)


def prepare_harnesses(project, tv, cost):
    prepare(project / 'app', tv)
    tests = ['--tests', '*.AmbientHarness']
    if (project / 'app/src/main/java' / package / 'OrbitScopeVisual.kt').exists():
        shutil.copy(here / 'ScopeHarness.kt', project / 'app/src/test/java' / package)
        tests += ['--tests', '*.ScopeHarness']
    if cost:
        view = project / 'app/src/main/java' / package / 'OrbitMotionView.kt'
        # Expose only in the disposable measurement copy.
        view.write_text(view.read_text().replace('private fun drawAmbient(', 'fun drawAmbient(')
                        .replace('private class GlassOrb', 'class GlassOrb')
                        .replace('private val orb by', 'val orb by'))
        template = (here / 'CostHarness.kt').read_text()
        extra = (here / 'CostTv.inc').read_text() if tv else ''
        (project / 'app/src/test/java' / package / 'CostHarness.kt').write_text(
            template.replace('        // TV_COST', extra))
        tests += ['--tests', '*.CostHarness']
    return tests


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', help='Git revision to measure without regression assertions')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--budgets-only', action='store_true', help='Run render allocation and shadow guards on all variants')
    mode.add_argument('--cost', action='store_true', help='Measure native Skia draws and analysis on the host JVM')
    parser.add_argument('--sdk-jar', type=Path, help='Reuse a cached copy of the same pinned Robolectric jar')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        os.environ['AMBIENT_CHECK'] = str(not args.baseline).lower()
        os.environ['AMBIENT_SDK'] = temp
        version = '14-robolectric-10818077-i7'
        jar = f'android-all-instrumented-{version}.jar'
        if args.sdk_jar:
            shutil.copyfile(args.sdk_jar, folder / jar)
        else:
            subprocess.run(['curl','-fsSL','--retry','2','-o',folder / jar,
                            f'https://repo.maven.apache.org/maven2/org/robolectric/android-all-instrumented/{version}/{jar}'], check=True)
        with (folder / jar).open('rb') as sdk:
            if hashlib.file_digest(sdk, 'sha256').hexdigest() != '3fdac2d463f431c6b8d83b9d0ca739e795de75fffedee648c6761bd4bd864701':
                raise RuntimeError('Unexpected Robolectric SDK checksum')
        for name in ['android','fire-tv']:
            print(name, flush=True)
            run(folder, name, args.baseline, args.cost, args.budgets_only)
