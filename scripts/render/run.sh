#!/usr/bin/env bash
# Run from the repo root, with the same SDK, website and download inputs as a debug build.
set -euo pipefail
: "${JAVA_HOME:?Use the build JDK}" "${ROBO_SDK:?Directory containing the API 34 instrumented jar}"
sdk=$(realpath "$ROBO_SDK")
(cd "$sdk" && echo '3fdac2d463f431c6b8d83b9d0ca739e795de75fffedee648c6761bd4bd864701  android-all-instrumented-14-robolectric-10818077-i7.jar' | sha256sum -c -)
site="$PWD/shared-app-inputs"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gcc -shared -fPIC -O2 -I"$JAVA_HOME/include" -I"$JAVA_HOME/include/linux" scripts/render/count.c -o "$tmp/count.so"
for p in ${APP:-android fire-tv}; do
    [[ $p == android || $p == fire-tv ]] || exit 2
    tar --exclude=build --exclude=.gradle --exclude=.kotlin -cf - "$p" | tar -C "$tmp" -xf -
    python3 scripts/render/probe.py "$p" "$tmp" "$@"
    cat >>"$tmp/$p/app/build.gradle.kts" <<KTS

dependencies { testImplementation("org.robolectric:robolectric:4.16.1") }
android { testOptions { unitTests.isIncludeAndroidResources = true } }
tasks.withType<Test>().configureEach {
    systemProperty("robolectric.dependency.dir", "$sdk")
    systemProperty("robolectric.offline", "true")
    systemProperty("render.counter", "$tmp/count.so")
    testLogging { showStandardStreams = true; exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
KTS
    task=testDebugUnitTest
    if [[ $p == fire-tv ]]; then task=testFireTvDebugUnitTest; fi
    (cd "$tmp/$p" && ./gradlew --no-configuration-cache -PorbitWebsite="$site" ":app:$task" --tests '*.RenderHarness')
done
