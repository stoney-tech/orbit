# Installation and recovery

Start from the version-specific links on [Orbit Downloads](https://orbitmedia.app/downloads). Each public release must list its package ID, supported OS and architectures, checksum, source, and signing information.

Verify the complete downloaded file against that release's checksum before installing it.

```sh
sha256sum -c SHA256SUMS
```

## Android and Fire TV

Compare the app ID, version code, ABI and signing certificate using Android SDK build-tools `aapt2 dump badging` and `apksigner verify --print-certs`. The Android Beta 18 package uses Android 14 or later and ARM64 or x86-64. The recorded regular Fire TV previews use API 30 and ARMv7.

Use a separate test profile for first-time candidate testing. For an in-place update, back up your app data through the supported device or app workflow first. Confirm that the APK has the same application ID, a compatible signer and a device-accepted version code. Keep the existing app package and profile in place.

An Android Beta 18 recovery package from earlier source may need a higher version code and the same signer to install over Beta 18. Verify the exact rebuilt recovery package and upgrade path. A recorded regular Fire TV recovery at the same version code can be used with the matching signer after a data-preservation check. The Fire TV test app has a separate package identity.

## Linux

A complete Linux release includes its runtime, resources, desktop launcher and verification instructions. The current overlay is part of an existing installation. Use that installation's tested desktop entry and keep its matching ASAR, unpacked assets and user profile together when preparing recovery.

The portability qualification includes a normal desktop launch, sandbox verification and launch after extracting to an ordinary user directory. Wait for the verified installer before replacing a working Linux installation.
