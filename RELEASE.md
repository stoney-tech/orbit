# Release process

## Prepare a release

1. Review the actual source and all third-party distribution requirements. Use a reviewed source snapshot with no private history. Keep release signing and owner configuration outside Git.
2. Assign a platform-specific tag bound to the reviewed source commit. Use the real version and package identity. Confirm the release's channel and scope from test evidence.
3. Build and locally sign the exact regular application. Verify the complete asset digest, package metadata, minimum OS, architecture, actual signer, native dependencies, notices and upgrade or recovery route. For Linux, test the complete installer through an ordinary sandboxed desktop launch.
4. Prepare `SHA256SUMS`, notes with limitations, exact source and notice information, and recovery guidance. Verify a second clean installation or use the appropriate isolated platform lane.

## Draft, verify and publish on GitHub

Use the authenticated maintainer account, a verified target repository and a tag that already exists on the selected commit. The current archives are held. Only the reviewed regular package and matching publication assets belong in the upload.

```sh
gh auth status --hostname github.com
gh repo view "$ORBIT_REPOSITORY" --json nameWithOwner,viewerPermission,isPrivate
gh release create "$ORBIT_TAG" --repo "$ORBIT_REPOSITORY" --verify-tag --draft \
  --prerelease --title "$ORBIT_RELEASE_TITLE" --notes-file "$ORBIT_RELEASE_NOTES" \
  "$ORBIT_REGULAR_ASSET" "$ORBIT_SUMS" "$ORBIT_SOURCE_ASSET" "$ORBIT_NOTICES"
```

Use `--prerelease` for experimental, preview and beta builds. As a separate check, download every intended asset from the draft, compare each full-file checksum, and repeat signature and package inspection against the release inventory. Then publish that exact draft. Keep the official signing environment local. Upload and verify release-specific corresponding source and notices with the same release. Any changed app binary needs a new immutable versioned asset and fresh evidence.

After publication, an unauthenticated reviewer downloads each full app and its checksum file from the exact versioned URL. Record size, SHA-256, package ID, signer and architecture. Update the reviewed `website/lib/project/release-manifest.json` only after that readback. Confirm its selected roles and website display. The website only displays links for verified released assets. It keeps working historical and recovery references unless the compatible replacement is verified.

The manual Public release readback workflow repeats the versioned public download and APK identity checks against the manifest, using no signing or publishing credentials. Run the same check locally with `python3 scripts/verify-public-releases.py` and Android Build Tools on the path. A manifest with no published assets has no readback results. Linux sandboxed install and launch, effective notices, and release-specific corresponding source still need the independent review.

## Repository configuration

Set the description to “Orbit Media apps and website”, the website to `https://orbitmedia.app`, and topics appropriate to the checked source. Protect the default branch from force pushes and deletion. Require the relevant checks once their hosted runs are verified. A solo project can use an ordinary pull request without a required second maintainer review. Enable and verify private vulnerability reporting before adding a GitHub security contact link.

Checks use hosted ephemeral runners, read-only default permissions and pinned actions. Keep signing, deployment and service credentials out of pull-request jobs. Published downloads remain independent of any account or hosted-service subscription.
