# Local Orbit checks

Read [AGENTS.md](../AGENTS.md), [development memory](performance/DEVELOPMENT_MEMORY.md), [next task](../NEXT_TASK.md) and applicable parent instructions. Identify the app checkout from the handoff and Git worktrees. Keep a separate checkpoint of staged, unstaged and untracked work including links. The helper only maps this integrated app layout. A website, source export or older standalone checkout needs its own instructions.

Use Python 3.11+ on Linux. From the app root run

    python3 -B scripts/orbit-dev.py doctor
    python3 -B scripts/orbit-dev.py plan --path fire-tv/app/src/main/java/com/example/orbittv/MainActivity.kt

Use the same path with doctor for platform prerequisites. Add --package only for a runnable debug build. Both commands include current work. At handoff use plan --changed --base with the actual verified ancestor. Omitting --base covers only changes since HEAD. Check out no other tree until ownership is clear. Unknown scope, failed discovery or a missing prerequisite requires review. Plans contain advice, never executable input.

## Prepare just what you need

Use the pinned setup in [BUILDING.md](../BUILDING.md) for full installs. The optional inputs command prepares only the TypeScript compiler used by the two native Xbox generators and the visualizer mirror check. It needs Node 24, the npm CLI and the existing verified offline tarball. It projects the pinned dependency from the current lock, disables lifecycle scripts and checks the installed tree against a full locked installation. It creates a private ignored .gradle/orbit-generator with links to this checkout's source. Run inputs again to verify reuse. A changed lock, generator, runtime or link requires review. Keep a failed tree intact and use a fresh worktree or the regular locked setup. Never point Linux, the website, CI or a release install at the subset. Gradle does not track the compiler itself here. Use fresh isolated generation if its identity changes.

    python3 -B scripts/orbit-dev.py inputs
    site_source="$PWD/.gradle/orbit-generator"

Set PATH and ANDROID_HOME in the invoking shell. Staging the downloader writes **both** app trees. Verify their outputs and the pinned ABI payload before packaging. For storage, pass the measured peak incremental MiB for each directory, including intermediates, caches and temporary copies. For example, space --need .=800 --need /tmp=1500 groups by filesystem, checks free inodes and uses the current user's quota where supported. Those numbers illustrate syntax only. Unknown quota or peak needs separate confirmation. No reservation is made.

## Private builds

From the workspace, confirm this handoff against Git first. Set `app` to the absolute path of the selected integrated checkout. The workspace launcher selects H104 by default. Its `--root` changes the app inputs, not the helper version. Inside a checkout use `python3 -B scripts/orbit-dev.py` with the same subcommands. Keep the SDK, existing debug identity, verified Gradle cache and offline npm store available.

    ./orbit-dev --root "$app" doctor
    ./orbit-dev --root "$app" space --need /tmp=1500
    ./orbit-dev --root "$app" inputs
    ./orbit-dev --root "$app" deps
    ./orbit-dev --root "$app" build --platform android

The last command previews the applicable checks. For Fire TV use `--platform fire-tv`. Stage the raw downloader and native libraries first via [the existing commands](../BUILDING.md) in the selected checkout. Keep intermediates on its own filesystem. Never redirect shared build links to historical work. If root is tight, a new private clone of the verified commit on an executable tmpfs can hold disposable output. Check the mount quota and memory first. Save code, receipts and artifacts to persistent private storage independently. A tmpfs disappears on restart.

For one assembly create a fresh owner-only receipt directory outside the app. Use an absolute path and check the exit code plus result.json. The log is private. The APK stays in the target build directory. Archive it separately if needed. Debug IDs can match owner packages. Never install them over owner apps.

    receipt=$(mktemp -d "$evidence/android.XXXXXXXX")
    ./orbit-dev --root "$app" build --platform android --run "$receipt"

Native builds run one offline Gradle assembly at a time with two workers, a 2 GiB Gradle heap, Kotlin daemon and incremental compilation. Project-local scratch and the daemon timeout apply only to these commands. Keep the same checkout for subsequent edits. Preserve normal Gradle configuration caching. No automatic retry or task forcing. Forecasts group by filesystem. The staged output floor is 1,605 MiB for Android ARM64 or 1,602 MiB for TV ARMv7. Add 256 MiB for Gradle and 16 MiB for the receipt. Preview assumes the receipt shares the Gradle volume. Execution checks its actual location. A separate receipt volume needs **144 MiB and 193 free inodes**, including its 16 MiB and 64 inode write allowance. Larger shared budgets already include the working margin. Allow extra for staging.

Use writable, executable temporary storage. Check swap activity alongside available memory. Native execution rechecks the admission budget before dispatch, including 6 GiB available under both the host and every visible cgroup v2 limit through the mount root. A missing mapping or lost known quota stops the job. Runtime reserves are 128 MiB and at least 129 inodes per volume and 1 GiB effective memory. Keep the VM, AI services and other active work intact. Add `--previous /path/to/result.json` to incorporate a larger measured peak from the same platform. One-second sampling can miss short peaks. Unknown limits, competing workloads and release builds require separate judgment.

For the Linux x64 development overlay, use the verified companion and pinned ASAR tool with the correct version for the product. For example, from this workspace with the H100 B product inputs use

    ./orbit-dev --root "$app" inputs --platform linux
    ./orbit-dev --root "$app" deps --platform linux
    ./orbit-dev --root "$app" build --platform linux --baseline "$PWD/work/orbit-ui-native" --asar "$PWD/work/orbit-build/desktop/node_modules/@electron/asar/lib/asar.js" --version 1.5.3-beta.1.h100dimensionb

Append `--run` with a different fresh private directory for one repack and verification. The offline projection has only TypeScript, esbuild and its matching Linux binary. Keep the full [source companion procedure](../linux-release/source-records/BUILD-APP.md) for full installations, release, CI and lock changes. Use its documented peer flags. A private overlay alone is insufficient for installation.

## One pass

* Give each check one owner. Identify work by task, source stamp, relevant ignored inputs, dependency and tool versions, generation, flags, fixture hashes, target, variant, filter, device, profile and independent pass. Preserve the first receipt and share it. Do not schedule a second pass for a report. Treat a changed input as superseding its dependent evidence. The source stamp cannot identify an external toolchain or deployed bytes.
* For mirror checks, first regenerate affected copies once from canonical inputs if needed. Run check without arguments to get a mirror stamp. Use a new, owner-only directory outside the checkout, shared by all workers for this check. Run check --expect STAMP --run DIRECTORY once, then report --run DIRECTORY. The check command covers only sync-visualizer-core.cjs --check. The receipt covers only that comparison. Never invoke the same guard twice. A start marker without a result means interrupted. Inspect it before proceeding.
* Run other verified commands directly with the project's normal controls. Preserve stdout, status, UTC, elapsed time, actual test discovery and output identity privately. A missing assertion, stale XML, truncation, failed subprocess or empty run cannot pass. Mark dependent steps blocked and continue independent work. No automatic retries. Distinguish executed tasks, cache hits and skips. Run wrappers serially. Inspect the final diff and regenerate the plan before dispatch. Compare overlay and packaged sources before Linux runtime claims.
* Reserve only authorized idle devices. Verify profile, ABI, signer, version and installed digest separately. Stop on owner activity. Keep fixture, emulator, injected input, physical controls, real playback and published evidence distinct. For visuals compare one difficult matched passage first, separate timing from recording and preserve required endurance tests.
* Close out the canonical records. Retain the product backlog, first failures and unmet prerequisites. Bypass the helper at any time with the existing project commands. No global service or recurring cleanup is installed.

## Paired Torznab lookup

The optional [computer adapter](../scripts/torznab-computer.py) runs alongside a configured desktop installation. It requires the installed `norbits_torrent_search.py` module, a loopback Jackett configuration and an owner-managed private pairing. Use a separate protected state directory per client with a TLS certificate, private key and random bearer token. The adapter accepts requests only from the configured private client address with the matching bearer token. The client pins the certificate. Never put pairing links or secrets in commands, reports or the repository.

Run `python3 -B scripts/torznab-computer.py --help` for launch arguments. The legacy `--tablet` argument specifies one allowed client address, including when that client is a TV. Use a separate port and credential for each additional client. Keep the computer online when this method is enabled. On the TV, open Connections, pair the computer, then select Remote Torznab and the paired computer under Search Functions.

For episode requests the adapter prioritizes matching labels before the 30-row limit. It preserves the original titles and hashes. The app remains responsible for provider permissions, cache status, episode and edition checks, and any required confirmation. Run the offline checks with `python3 -B scripts/test_torznab_computer.py`.
