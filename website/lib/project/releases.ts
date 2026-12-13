import {repository, validRepository} from './config';
import data from './release-manifest.json';

export const releasePlatforms = ['android', 'fire-tv', 'linux'] as const;
type Platform = typeof releasePlatforms[number];
const channels = ['stable', 'beta', 'preview', 'experimental'] as const;
type Channel = typeof channels[number];
type Fields = Record<string, unknown>;

type Publication = {
  date: string;
  downloadUrl: string;
  notesUrl: string;
  checksumsUrl: string;
  readback: {verifiedAt: string; bytes: number; sha256: string};
};

export type Release = {
  id: string;
  platform: Platform;
  channel: Channel;
  version: string;
  versionCode: number | null;
  debianVersion: string | null;
  applicationId: string;
  architectures: string[];
  minimumOs: string;
  assetFilename: string;
  bytes: number;
  sha256: string;
  signerSha256: string | null;
  source: {commit: string | null; tag: string | null; provenance: string; evidenceSha256: string | null};
  verification: string;
  knownIssues: string[];
  installation: string;
  publication: Publication | null;
};

export type ReleaseSelection = {
  availabilityNote: string;
  recommended: Release | null;
  experimental: Release | null;
  previous: Release[];
};

const supportedArchitectures: Record<Platform, readonly string[]> = {
  android: ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'],
  'fire-tv': ['armeabi-v7a', 'arm64-v8a'],
  linux: ['x86_64', 'aarch64'],
};

function need(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(`Release manifest: ${detail}`);
}

function object(value: unknown, field: string): Fields {
  need(value && typeof value === 'object' && !Array.isArray(value), `${field} must be an object`);
  return value as Fields;
}

function line(value: unknown, field: string): string {
  need(typeof value === 'string' && value.trim() && value.length <= 600 && !/[\u0000-\u001f]/.test(value),
    `${field} must be nonempty text`);
  return value;
}

function sha(value: unknown, field: string): string {
  need(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), `${field} must be a lowercase SHA-256 digest`);
  return value;
}

function positiveInt(value: unknown, field: string): number {
  need(typeof value === 'number' && Number.isSafeInteger(value) && value > 0, `${field} must be a positive integer`);
  return value;
}

function textList(value: unknown, field: string): string[] {
  need(Array.isArray(value), `${field} must be a list`);
  return (value as unknown[]).map(entry => line(entry, field));
}

function date(value: unknown, field: string): string {
  const normalized = line(value, field);
  const time = Date.parse(normalized);
  need(/^\d{4}-\d{2}-\d{2}$/.test(normalized) && Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === normalized, `${field} must be a calendar date`);
  return normalized;
}

function parseRelease(value: unknown, ownerRepo: string | null): Release {
  const row = object(value, 'release');
  const id = line(row.id, 'id');
  const platform = releasePlatforms.find(candidate => candidate === row.platform);
  const channel = channels.find(candidate => candidate === row.channel);
  need(platform && channel && /^[a-z0-9][a-z0-9._-]{0,119}$/.test(id), `invalid identity or channel for ${id}`);

  const version = line(row.version, `${id} version`);
  const versionCode = platform === 'linux' ? null : positiveInt(row.versionCode, `${id} versionCode`);
  need(platform !== 'linux' || row.versionCode === null, `${id} Linux versionCode must be null`);
  const applicationId = line(row.applicationId, `${id} applicationId`);
  const validId = platform === 'fire-tv' ? applicationId === 'com.example.orbittv.firetv'
    : platform === 'android' ? /^(com\.example\.orbittv)(\.beta)?$/.test(applicationId)
    : /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(applicationId);
  need(validId, `${id} has an unexpected regular-package application ID`);

  const architectures = textList(row.architectures, `${id} architectures`);
  need(architectures.length && new Set(architectures).size === architectures.length &&
    architectures.every(abi => supportedArchitectures[platform].includes(abi)), `${id} has an invalid platform architecture`);
  const assetFilename = line(row.assetFilename, `${id} assetFilename`);
  const supportedFilename = platform === 'linux' ? /\.(appimage|deb|rpm|tar\.(gz|xz)|zip)$/i : /\.apk$/i;
  need(/^[A-Za-z0-9][A-Za-z0-9._-]{1,179}$/.test(assetFilename) && supportedFilename.test(assetFilename) &&
    !/ui[-_.]?test|android[-_.]?test|instrumentation|companion|overlay|\.asar(?:\.|$)/i.test(assetFilename),
  `${id} must name a regular application package for its platform`);
  let debianVersion: string | null = null;
  if (/\.deb$/i.test(assetFilename)) {
    debianVersion = line(row.debianVersion, `${id} Debian package version`);
    need(/^(?:[0-9]+:)?[0-9][A-Za-z0-9.+~:-]*$/.test(debianVersion) && architectures.length === 1,
      `${id} needs an exact Debian package version and architecture`);
  } else {
    need(row.debianVersion == null, `${id} Debian package version requires a .deb asset`);
  }

  const bytes = positiveInt(row.bytes, `${id} bytes`);
  const sha256 = sha(row.sha256, `${id} sha256`);
  const signerSha256 = row.signerSha256 === null && platform === 'linux' ? null : sha(row.signerSha256, `${id} signerSha256`);
  const source = object(row.source, `${id} source`);
  const commit = source.commit === null ? null : line(source.commit, `${id} source commit`);
  need(commit === null || /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit), `${id} source commit must be exact`);
  const tag = source.tag === null ? null : line(source.tag, `${id} source tag`);
  const tagPrefix = platform === 'fire-tv' ? /^fire-?tv-/ : new RegExp(`^${platform}-`);
  need(tag === null || (/^[a-z0-9][a-z0-9._-]{0,119}$/i.test(tag) && tagPrefix.test(tag)),
    `${id} tag must identify its platform`);
  const evidenceSha256 = source.evidenceSha256 === null ? null : sha(source.evidenceSha256, `${id} source evidence`);
  need(commit || evidenceSha256, `${id} needs an exact source or reviewed checkpoint fingerprint`);

  let publication: Publication | null = null;
  if (row.publication !== null) {
    need(ownerRepo && validRepository(ownerRepo) && commit && tag, `${id} needs the verified repository, source commit and tag`);
    const release = object(row.publication, `${id} publication`);
    const github = `https://github.com/${ownerRepo}/releases`;
    const assetRoot = `${github}/download/${encodeURIComponent(tag)}`;
    const downloadUrl = `${assetRoot}/${encodeURIComponent(assetFilename)}`;
    const notesUrl = `${github}/tag/${encodeURIComponent(tag)}`;
    const checksumsUrl = `${assetRoot}/SHA256SUMS`;
    need(release.downloadUrl === downloadUrl && release.notesUrl === notesUrl && release.checksumsUrl === checksumsUrl,
      `${id} links must point to the exact versioned official GitHub assets and release notes`);
    const readback = object(release.readback, `${id} public readback`);
    const verifiedAt = line(readback.verifiedAt, `${id} public readback timestamp`);
    need(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(verifiedAt) && Number.isFinite(Date.parse(verifiedAt)) &&
      readback.bytes === bytes && readback.sha256 === sha256, `${id} needs matching full-file public readback evidence`);
    publication = {date: date(release.date, `${id} publication date`), downloadUrl, notesUrl, checksumsUrl,
      readback: {verifiedAt, bytes, sha256}};
  }

  return {id, platform, channel, version, versionCode, debianVersion, applicationId, architectures,
    minimumOs: line(row.minimumOs, `${id} minimumOs`), assetFilename, bytes, sha256, signerSha256,
    source: {commit, tag, provenance: line(source.provenance, `${id} source provenance`), evidenceSha256},
    verification: line(row.verification, `${id} verification`), knownIssues: textList(row.knownIssues, `${id} known issues`),
    installation: line(row.installation, `${id} installation`), publication};
}

export function parseReleaseManifest(value: unknown, ownerRepo: string | null): Record<Platform, ReleaseSelection> {
  const manifest = object(value, 'root');
  need(manifest.schemaVersion === 1 && Array.isArray(manifest.releases), 'unsupported schema or missing releases list');
  const platforms = object(manifest.platforms, 'platform selections');
  need(Object.keys(platforms).length === releasePlatforms.length, 'each platform needs an explicit selection');
  const releases = new Map<string, Release>();
  const versions = new Set<string>();
  const names = new Set<string>();
  for (const packageInfo of manifest.releases as unknown[]) {
    const release = parseRelease(packageInfo, ownerRepo);
    const version = `${release.platform}/${release.version}`;
    const file = release.assetFilename.toLowerCase();
    need(!releases.has(release.id) && !versions.has(version) && !names.has(file), `duplicate release identity ${release.id}`);
    releases.set(release.id, release);
    versions.add(version);
    names.add(file);
  }

  const selected = new Set<string>();
  const expected = {} as Record<Platform, ReleaseSelection>;
  for (const platform of releasePlatforms) {
    const choice = object(platforms[platform], platform);
    const select = (id: unknown): Release => {
      const key = line(id, `${platform} release selection`);
      const release = releases.get(key);
      need(release?.platform === platform && !selected.has(key), `${platform} cannot select ${key}`);
      selected.add(key);
      return release;
    };
    const recommended = choice.recommended === null ? null : select(choice.recommended);
    const experimental = choice.experimental === null ? null : select(choice.experimental);
    need(Array.isArray(choice.previous), `${platform} previous releases must be a list`);
    need(recommended?.channel !== 'experimental' && (!experimental || experimental.channel === 'experimental'),
      `${platform} recommended and experimental channels must stay separate`);
    expected[platform] = {recommended, experimental, previous: (choice.previous as unknown[]).map(select),
      availabilityNote: line(choice.availabilityNote, `${platform} availability note`)};
  }
  need(selected.size === releases.size, 'every indexed release needs an explicit platform selection');
  return expected;
}

// Last reviewed release data ships with the page and works without a GitHub API request.
export const platformReleases = parseReleaseManifest(data, repository?.slug ?? null);
