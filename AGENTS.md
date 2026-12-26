# Agent instructions for Orbit

For Codex and any other coding agent working in this repository.

## Before any task

1. Read `docs/performance/DEVELOPMENT_MEMORY.md` (the canonical project memory) and `NEXT_TASK.md`.
2. Follow both files. If a task conflicts with them, stop and raise it instead of guessing.

## Memory files

- Never create a competing memory file (such as `MEMORY.md` or a second copy of the memory).
- When a task calls for a memory update, update `docs/performance/DEVELOPMENT_MEMORY.md` and `NEXT_TASK.md` instead.

## Preserve approved behavior

Do not change approved behavior unless the task explicitly says so: provider order, exact file and episode identity, cancellation, saved progress, credentials, native playback, remote focus, and the approved buffering graphic.

Match the approved UI references. Do not revive superseded designs.

## Git and collaboration

- Never reset, discard or overwrite other people's work.
- No force-pushes. No pushes to `main`.
- Work on a branch and open a draft pull request. Nothing is merged without the owner's explicit go-ahead.

## Secrets

Keep credentials, keys, tokens and account-bearing URLs out of logs, screenshots, reports and pull request text.

## Tests

Run the relevant tests once, without automatic retries, and report the pass/fail counts.

## Local development shortcut

After the required reads, see [Local Orbit checks](docs/DEV_WORKFLOW.md). Use `python3 -B scripts/orbit-dev.py doctor` from the verified app checkout. Plan intended paths before edits and the actual diff against the verified base afterward. Preserve user work separately. Keep one owner per output and test, reuse only verified input trees and distinguish host, package and device evidence. This shortcut leaves required verification, publication rules and the existing backlog in force. Preview private debug assemblies with build --platform android or fire-tv. Use a new external receipt directory with --run for each actual assembly. Keep wrapper builds serial and preserve verified warm state. See the local workflow for the Linux overlay and quota checks. Check the selected temporary mount, user quota and effective memory through the visible cgroup root. A standalone receipt volume needs 144 MiB and 193 inodes.
