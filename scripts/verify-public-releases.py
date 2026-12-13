#!/usr/bin/env python3
"""Independently read back the versioned GitHub URLs in the website manifest."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}")
RELEASE_HOSTS = {"github.com", "release-assets.githubusercontent.com",
                 "objects.githubusercontent.com", "github-releases.githubusercontent.com"}
BUFFER_SIZE = 1024 * 1024


class ReleaseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        destination = urlsplit(newurl)
        if (destination.scheme != "https" or destination.hostname not in RELEASE_HOSTS
                or destination.port not in (None, 443) or destination.username is not None
                or destination.path.startswith("/login")):
            raise ValueError("unexpected GitHub release redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def open_public(url):
    return build_opener(ReleaseRedirect()).open(
        Request(url, headers={"User-Agent": "Orbit release readback", "Accept-Encoding": "identity"}),
        timeout=45,
    )


def verify_tag(repository, tag, expected_commit):
    ref = f"refs/tags/{tag}"
    result = subprocess.run(
        ["git", "ls-remote", "--exit-code", f"https://github.com/{repository}.git", ref, f"{ref}^{{}}"],
        check=True, capture_output=True, text=True, timeout=45,
        cwd=tempfile.gettempdir(),
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_GLOBAL": os.devnull,
             "GIT_CONFIG_NOSYSTEM": "1", "GIT_ASKPASS": os.devnull, "SSH_ASKPASS": os.devnull,
             "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "credential.helper", "GIT_CONFIG_VALUE_0": ""},
    )
    refs = {name: sha for sha, name in (line.split("\t") for line in result.stdout.splitlines())}
    if refs.get(f"{ref}^{{}}", refs.get(ref)) != expected_commit:
        raise ValueError("remote tag resolves to a different commit")


def verify_apk(path, release, aapt2, apksigner):
    output = subprocess.run([aapt2, "dump", "badging", str(path)], check=True,
                            capture_output=True, text=True, timeout=60).stdout
    package = re.search(r"^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'",
                        output, re.MULTILINE)
    expected = (release["applicationId"], str(release["versionCode"]), release["version"])
    if not package or package.groups() != expected or "application-debuggable" in output:
        raise ValueError("wrong APK package, version, or release variant")
    native = re.search(r"^native-code:(.*)$", output, re.MULTILINE)
    if not native or set(re.findall(r"'([^']+)'", native[1])) != set(release["architectures"]):
        raise ValueError("APK architectures do not match")
    minimum_api = re.search(r"\(API (\d+)\)", release["minimumOs"])
    actual_api = re.search(r"^(?:minSdkVersion|sdkVersion):'(\d+)'", output, re.MULTILINE)
    if not minimum_api or not actual_api or minimum_api[1] != actual_api[1]:
        raise ValueError("APK minimum API does not match")
    signatures = subprocess.run([apksigner, "verify", "--print-certs", str(path)], check=True,
                                capture_output=True, text=True, timeout=60).stdout
    signers = re.findall(r"Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})", signatures)
    if [digest.lower() for digest in signers] != [release["signerSha256"]]:
        raise ValueError("APK signer does not match")


def verify_deb(path, release):
    architectures = {"x86_64": "amd64", "aarch64": "arm64"}
    platform_abis = release["architectures"]
    if len(platform_abis) != 1 or platform_abis[0] not in architectures or not release.get("debianVersion"):
        raise ValueError("missing Debian package version or architecture")
    result = subprocess.run(["dpkg-deb", "--field", str(path), "Package", "Version", "Architecture"],
                            check=True, capture_output=True, text=True, timeout=30)
    expected = {f"Package: {release['applicationId']}", f"Version: {release['debianVersion']}",
                f"Architecture: {architectures[platform_abis[0]]}"}
    fields = result.stdout.splitlines()
    if len(fields) != len(expected) or set(fields) != expected:
        raise ValueError("Debian package ID, version or architecture does not match")


def verify_release(repository, release, args):
    publication = release["publication"]
    tag = release["source"]["tag"]
    commit = release["source"]["commit"]
    filename = release["assetFilename"]
    if not (re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}", tag)
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{1,179}", filename)
            and re.fullmatch(r"[a-f0-9]{40}", commit)):
        raise ValueError("missing immutable release identity")
    base = f"https://github.com/{repository}/releases"
    asset = f"{base}/download/{quote(tag)}"
    expected_urls = {
        "downloadUrl": f"{asset}/{quote(filename)}",
        "notesUrl": f"{base}/tag/{quote(tag)}",
        "checksumsUrl": f"{asset}/SHA256SUMS",
    }
    if any(publication.get(key) != value for key, value in expected_urls.items()):
        raise ValueError("unexpected or non-versioned release URL")
    verify_tag(repository, tag, commit)
    with open_public(publication["notesUrl"]) as notes:
        if notes.status != 200 or notes.headers.get_content_type() != "text/html":
            raise ValueError("release notes did not return a public HTML page")
    with open_public(publication["checksumsUrl"]) as checksums:
        data = checksums.read(BUFFER_SIZE + 1)
        if checksums.status != 200 or len(data) > BUFFER_SIZE:
            raise ValueError("unexpected checksum asset response")
    expected = re.findall(rf"^([a-f0-9]{{64}}) [ *]{re.escape(filename)}$", data.decode(), re.MULTILINE)
    if expected != [release["sha256"]]:
        raise ValueError("SHA256SUMS does not identify the expected archive")

    digest = hashlib.sha256()
    size = 0
    with tempfile.TemporaryDirectory(prefix="orbit-release-readback-") as directory:
        package = Path(directory, filename)
        with open_public(publication["downloadUrl"]) as response, package.open("xb") as file:
            content_type = response.headers.get_content_type()
            if (response.status != 200 or not content_type.startswith("application/")
                    or content_type in {"application/json", "application/xhtml+xml"}
                    or response.headers.get_filename() != filename):
                raise ValueError("archive filename or response content type does not match")
            while chunk := response.read(BUFFER_SIZE):
                size += len(chunk)
                if size > release["bytes"]:
                    raise ValueError("download exceeds the reviewed archive size")
                digest.update(chunk)
                file.write(chunk)
        if size != release["bytes"] or digest.hexdigest() != release["sha256"]:
            raise ValueError("complete download size or SHA-256 does not match")
        if release["platform"] in {"android", "fire-tv"}:
            verify_apk(package, release, args.aapt2, args.apksigner)
            suffix = " · APK identity and signer verified"
        elif release["platform"] == "linux" and package.suffix.lower() == ".deb":
            verify_deb(package, release)
            suffix = " · Debian package identity verified"
        else:
            suffix = " · Linux install checks separate"
    print(f"{release['id']}: {size} bytes · {digest.hexdigest()} · {content_type}{suffix}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--aapt2", default="aapt2", help="path to the Android aapt2 tool")
    parser.add_argument("--apksigner", default="apksigner", help="path to the Android apksigner tool")
    args = parser.parse_args()
    project = ROOT / "website/lib/project"
    manifest = json.loads((project / "release-manifest.json").read_text())
    published = [release for release in manifest["releases"] if release["publication"] is not None]
    if not published:
        print("No public assets are advertised. Public asset readback did not run.")
        return
    repository = json.loads((project / "project-config.json").read_text())["repository"]
    if not REPOSITORY.fullmatch(repository):
        parser.exit(1, "No verified GitHub repository is configured.\n")
    for release in published:
        try:
            verify_release(repository, release, args)
        except ValueError as error:
            parser.exit(1, f"{release['id']}: {error}\n")
        except (OSError, subprocess.SubprocessError) as error:
            # Transport exceptions may include the signed redirect URL.
            parser.exit(1, f"{release['id']}: {type(error).__name__}\n")


if __name__ == "__main__":
    main()
