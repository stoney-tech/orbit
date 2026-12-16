# Source provenance

This is a staged initial snapshot of distinct Orbit projects. Each published asset must identify its own reviewed source, tag, runtime dependencies and build instructions.

| Directory | Reviewed input |
| --- | --- |
| `website` | The existing Orbit website at source commit `25e6623277e8ba50bfaca39c7a6b1306923ad4bc`, derived from the live version 106 source at `e7149e9567e436caf7f27de5c03ea4aee924b50d`. Production bindings are excluded. Shared Android generator and provider inputs are preserved as their own paths. |
| `android` | Android Beta 18, verified against the matching private source records. Intake file manifest SHA-256 `82d7607d34c29592380799ceb5f0b979f26f52c3e29e16b769ca0b4d9bcb06e5`. |
| `fire-tv` | Regular Fire TV Preview 50 source checkpoint. Intake file manifest SHA-256 `a76bbe76d5dfa634917f7c5775ecc99658de639202cd1db94fd4d505b4ed3fde`. This snapshot is from H61. The later smooth-line, no-pixels requirement is pending. |
| `linux-overlay` | Maintained desktop overlay at `686ea96a963ec4125de352ee2db9a390727f2881` plus its reviewed working changes. Intake file manifest SHA-256 `957619af18c9109a17d8a5094c39c2329ec741b77cbd341926a9495ca29bcf1e`. The complete desktop runtime and corresponding-source review remain separate. |

The website Source on GitHub and license-link update mirrors hosted site source commit `a65759d622e98a05389872ad7ef23f700a3adc0a` on top of the reviewed website baseline.

The `website` directory was later moved to a separate website repository with its history preserved. The Android and Fire TV build inputs it supplied stay here in `shared-app-inputs/`, and the release readback files stay in `release-manifest/`.

The Fire TV renderer and its ten scene definitions are included. Eleven optional raster files derived from the private reference pack are excluded pending redistribution clearance. The existing fallback renders the scenes without those files. Private packaged previews retain their archived identities.

[Build instructions](BUILDING.md) identify the executable inputs supplied outside this source tree. [Third-party notices](THIRD_PARTY_NOTICES.md) record current attribution scope. The [Downloads page](https://orbitmedia.app/downloads) reports what is actually available.
