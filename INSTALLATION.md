# Installation and recovery

Start from the version-specific links on [Orbit Downloads](https://orbitmedia.app/downloads). Each public release must list its package ID, supported OS and architectures, checksum, source, and signing information.

Verify the complete downloaded file against that release's checksum before installing it.

```sh
sha256sum --check --ignore-missing SHA256SUMS
```

## Android and Fire TV

Compare the app ID, version code, ABI and signing certificate using Android SDK build-tools `aapt2 dump badging` and `apksigner verify --print-certs`. The Android Beta 18 package uses Android 14 or later and ARM64 or x86-64. The recorded regular Fire TV previews use API 30 and ARMv7.

Use a separate test profile for first-time candidate testing. For an in-place update, back up your app data through the supported device or app workflow first. Confirm that the APK has the same application ID, a compatible signer and a device-accepted version code. Keep the existing app package and profile in place.

An Android Beta 18 recovery package from earlier source may need a higher version code and the same signer to install over Beta 18. Verify the exact rebuilt recovery package and upgrade path. A recorded regular Fire TV recovery at the same version code can be used with the matching signer after a data-preservation check. The Fire TV test app has a separate package identity.

## Linux

On Ubuntu 26.04 AMD64 with a desktop session, download and verify the release's `.deb` file. Run the install command from its download directory. APT installs the required system media packages.

```sh
sudo apt install ./Orbit-Linux-1.5.3-beta.1.stability.3-2-ubuntu-26.04-amd64.deb
```

Open **Orbit Media** from the applications menu, or run `orbit-media-linux` as your regular user. The package installs a launcher-specific AppArmor profile for the Chromium sandbox. See the release notes for the tested desktop environment.

Keep a backup of your Orbit profile and your previous installer. To remove this Debian package, close Orbit and run `sudo apt remove orbit-media-linux`. The package removal leaves your home directory and media in place. To recover the earlier installation, use its retained launcher and matching runtime and restore its saved profile if required.
