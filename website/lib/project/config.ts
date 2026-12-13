import config from './project-config.json';

export const siteURL = new URL(config.siteUrl);
const validEmail = (value: string) => /^[a-z0-9.!$&'*+_=-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
export const supportAddress = config.supportContact;
export const securityAddress = validEmail(config.securityContact) ? config.securityContact : supportAddress;
export const copyrightAddress = validEmail(config.copyrightContact) ? config.copyrightContact : supportAddress;
export const tagline = 'Your media. Your universe.';
export const description = 'One independent media center for your music, movies, television, and personal libraries.';

export function validRepository(value: string): string | null {
  return /^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_-][a-z\d._-]{0,99}$/i.test(value) ? value : null;
}

const slug = validRepository(config.repository.trim());
const repositoryURL = slug ? `https://github.com/${slug}` : null;

export function repositoryFile(path: string) {
  const parts = path.split('/');
  if (!repositoryURL || parts.some(part => !/^[a-z\d_.-]+$/i.test(part) || part === '.' || part === '..')) return null;
  return `${repositoryURL}/blob/HEAD/${parts.join('/')}`;
}

export const repository = repositoryURL && slug ? {
  slug,
  url: repositoryURL,
  releases: `${repositoryURL}/releases`,
  issues: `${repositoryURL}/issues`,
  discussions: config.discussions ? `${repositoryURL}/discussions` : null,
  license: repositoryFile(config.licenseFile),
  notice: repositoryFile(config.noticeFile),
  contributing: repositoryFile(config.contributingFile),
  security: repositoryFile(config.securityFile),
  sdk: repositoryFile('website/docs/orbit-plugin-sdk.md'),
} : null;

export const sourceHref = repository?.url ?? '/about#source';
export const projectLicense = repository?.license && config.license.trim() ? config.license.trim() : null;
