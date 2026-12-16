# Orbit visualizer handoff

Android and Fire TV share the smooth, particle-free Oscilloscope (ORB-024). The TV Velvet Nebula background remains available. Linux alone offers [Strands (preview)](docs/VISUALIZER_STRANDS.md) alongside Classic, the default. The website lives in a separate private repository.

## Before release

1. Resolve the legacy renderer React peer conflict and refresh the Linux source records with the release owner. Verify a clean rebuild before updating any digest. See [the audit](docs/VISUALIZER_AUDIT.md).
2. Run the packaged app with a working Chromium sandbox. Play real music and check the style selector, reduced motion, pause and quiet-to-live wake. Compare CPU and frame times in Classic and Strands. Verify the installer on Linux.
3. Check native scope quality on Android and a Fire TV Stick at normal and throttled cadence. Measure redraws and memory use during background, battery saver and video transitions.

Keep the [existing performance work](docs/performance/) separate. Run the shared generator check after changing visualizer inputs.
