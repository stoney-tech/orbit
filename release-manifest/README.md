# Release manifest

`release-manifest.json` and `project-config.json` were moved unchanged from `website/lib/project/`. `scripts/verify-public-releases.py` reads them. The website's Downloads page keeps its own copy of the manifest, so update both copies after a verified release.
