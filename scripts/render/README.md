# Render regression harness

Run from the repository root on Linux with a JDK including JVMTI headers, gcc, Python 3, and the same SDK, staged download inputs and shared website modules as the debug builds. Put Maven artifact `org.robolectric:android-all-instrumented:14-robolectric-10818077-i7` in `ROBO_SDK`. The runner checks its digest. Only disposable app copies receive the test dependency, native counter and app instrumentation. The optional argument replaces MainActivity from a Git ref, which isolates the only production file changed per app.

```bash
export ROBO_SDK=/tmp/ambient-sdk
for p in android fire-tv; do
    APP="$p" bash scripts/render/run.sh c52b72bf42f84fd752c71c9db3dec3236d259f2b >"/tmp/base-$p.log" 2>&1 || exit 1
    APP="$p" bash scripts/render/run.sh >"/tmp/candidate-$p.log" 2>&1 || exit 1
    python3 scripts/render/compare.py "/tmp/base-$p.log" "/tmp/candidate-$p.log" || exit 1
done
```

The API 34 harness uses real MainActivity page builders, with eight synthetic movies and eight series, no posters and one local detail entry. It bypasses startup imports, audio binding, resume jobs and device pacing/thermal monitoring. No time is advanced to fetch the dashboard. Each action calls show or switch directly except scroll, the Android details Back control, TV handleBack and dispatched TV Down, Menu and Right key pairs. TV uses Leanback, non-touch mode and synchronizes Robolectric's shadow currentFocus to the real view tree before each action. A blank text field is identified by its class.

The test drains immediate work on the paused looper, with motion stopped and animator duration scale zero. It hashes full, unmasked, native-graphics ARGB_8888 scene pixels. The debug views use mdpi 390×780 and 960×540 configurations. Each hash is outside the timed window. Root measure/layout counts cover OrbitGlassScene only. Added and removed counts compare the View identities reachable under that root across an action. They omit transient objects and detached adapter pools. Listener counts cover non-null View.ListenerInfo mOn*Listener* slots, counting collection entries. The test checks removed views are detached, repeats watchlist/home three times, checks stable accent observers and listeners, verifies a local catalogue Glide request clears on detach, and checks configuration replacement.

JVM proxy values include navigation and immediate looper work. Bytes come from ThreadMXBean. Objects count HotSpot SampledObjectAlloc callbacks at zero sampling interval on the calling thread. JVM optimizations and sampling boundaries can affect counts. CPU, wall and allocation counters include instrumentation, class loading and JIT effects. Never infer hardware timing or energy use from these samples.
