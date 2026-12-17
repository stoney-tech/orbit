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
