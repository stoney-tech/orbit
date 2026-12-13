# Orbit plugin SDK

The version 1 contracts are in [contracts.ts](../lib/universal-media/contracts.ts). The [official catalogue](../lib/universal-media/catalogue/orbit-plugins.json) supplies the bundled manifests. Android reads that catalogue as an app asset. Linux compiles the TypeScript host into the existing Electron archive.

## Manifests and adapters

Use a stable, namespaced ID and a three-part version. The manifest declares its minimum Orbit version, API version, platforms, category, capabilities, permissions, dependencies, configuration fields, publisher, license, update channel and integrity mode.

Implement the operations your manifest advertises. The initial host dispatches browse, search, metadata, source resolution, connection tests and progress reporting. Other capability names reserve space for future implementations. The desktop host shares initialization across parallel calls, passes an abort signal, and scopes access to one approved provider. UI callers receive media records and opaque source IDs. Provider playback credentials stay with the native host.

A search result can have several source references. The source reference identifies the provider, connection and provider-specific item key. Use stable provider IDs and report available cross-provider identifiers. An episode keeps its own identity. Keep editions separate when they are identified as different editions.

## Declarative packages

Linux accepts signed local packages using the existing Local library adapter. The [video shelf example](../examples/orbit-local-video-plugin.json) is a complete unsigned development payload. Its `profile` declares the built-in adapter and its media filter. The validator accepts `video` and `music` for this profile. The package gets only the `local-library` permission. Its configuration values and executable code are supplied by Orbit’s built-in adapter.

Inspect the development payload with the dependencies already installed in this checkout.

```bash
node scripts/validate-orbit-plugin.mjs examples/orbit-local-video-plugin.json
```

For distribution, sign the original UTF-8 payload bytes with Ed25519. Wrap those bytes and the detached 64-byte signature as standard padded Base64 strings under `payload` and `signature`. Distribute the publisher’s public key and SHA-256 fingerprint of its DER SubjectPublicKeyInfo through a trusted channel. Keep the publisher’s private key out of packages and source control.

```bash
node scripts/validate-orbit-plugin.mjs package.orbit-plugin.json publisher.pem <sha256-fingerprint>
```

Open **Settings → Plugins → Signed plugin packages** in Linux to choose the signed file. Orbit verifies the fingerprint and signature and shows the publisher and permissions before installation. A new package starts disabled. Updates use a strictly higher version and the original signing key. A permission increase returns the package to the disabled state pending approval. Package removal clears its grant record.

Test an initial install, a same-key update, a modified payload, an unexpected signer, a version downgrade, cancellation and uninstall. Verify data handling with only the documented permission set. Include the package license and its notices with any published catalogue entry.

## Repository catalogue specification

A repository can publish a UTF-8 JSON catalogue inside the same signed envelope. The payload uses `format: 1`, an ISO 8601 `publishedAt`, a finite ISO 8601 `expiresAt`, and `plugins`, `revoked`, and `advisories` arrays. The repository publisher and its signing fingerprint are pinned independently of the catalogue.

Each plugin entry contains its manifest, the HTTPS package URL on the repository origin and the lowercase SHA-256 of the exact envelope file bytes. Revocations identify an ID and its affected version. Advisories identify an ID, affected versions, a summary and an HTTPS advisory URL.

A compatible downloader verifies expiry, signature, same-origin package URL, package digest, embedded manifest, version and revocation before offering an update. Updates require a user action. The Linux package manager currently installs files chosen through the system file picker. URL repository discovery and updates from catalogues are specified for a later integration.

## Playback boundaries

The media provider supplies source metadata and credentials scoped to its connection. It does not own the playback engine, user database, presentation or visualizers. Linux routes authenticated Jellyfin media through an in-process loopback reader to MPV. Android uses its private file-descriptor reader and native MPV. Playback-engine extensions belong in the application package and need separate platform verification.
