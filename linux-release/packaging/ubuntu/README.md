# Ubuntu Linux package

This recipe stages Orbit Media on Ubuntu 26.04 amd64. The old extracted archive has a relocatable binary. On default Ubuntu the binary could not create its Chromium sandbox from an ordinary unregistered location. Install the application at a fixed root-owned pathname so a package-specific AppArmor rule can follow it. The rule grants the existing Chromium sandbox permission to create its required user namespace.

Use Bash, Python 3.11 or later, Node.js with `@electron/asar` 3.4.1, GNU tar, and `dpkg-deb` with Zstandard support. Build as an ordinary user. Download the [upstream Electron Linux x64 release ZIP](https://github.com/electron/electron/releases/download/v45.2.1/electron-v45.2.1-linux-x64.zip) and rebuild the H50 application payload using the matching source bundle. Stage the rebuilt `app.asar`, `orbit_blender_discovery.py`, and the 12 listed unpacked sources below `resources/`. Stage the generated Orbit brand `icon.png` at the application stage root. The application allowlist and hashes are in `runtime-components.json`. The recipe verifies the Electron ZIP and each application file before packaging.

```sh
packaging/ubuntu/build-deb.sh --components \
    /path/to/electron-v45.2.1-linux-x64.zip \
    /path/to/rebuilt-h50-app-stage \
    /path/to/node_modules/@electron/asar \
    /path/to/output
```

The ASAR repacker changes only the version string in `package.json` and verifies the other packed contents. The Ubuntu FFmpeg dependency supplies helper executables at their existing resource paths. The package keeps Electron and its linked Chromium FFmpeg library. The component build takes no user profile, historical runtime tar or old standalone helper binaries. Pair this recipe with the verified corresponding application and dependency source inventory.
