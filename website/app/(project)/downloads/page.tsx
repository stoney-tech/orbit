import {Download} from 'lucide-react';
import {GuideLink, LaunchLink, PageIntro, ProjectIcon, ProjectLink, SourceLink, Status} from '@/components/project/site';
import {repository, supportAddress} from '@/lib/project/config';
import {projectMetadata} from '@/lib/project/metadata';
import {platformReleases, releasePlatforms, type Release, type ReleaseSelection} from '@/lib/project/releases';

export const metadata = projectMetadata('/downloads', 'Downloads',
  'Check the available Orbit builds for Android, Fire TV and Linux, and find installation and verification details.');

const platformLabels = {
  android: {name: 'Android', icon: 'phone'},
  'fire-tv': {name: 'Fire TV', icon: 'tv'},
  linux: {name: 'Linux', icon: 'monitor'},
} as const;
const channels = {stable: 'Stable', beta: 'Beta', preview: 'Preview', experimental: 'Experimental'} as const;
const formatDate = new Intl.DateTimeFormat('en', {dateStyle: 'medium', timeZone: 'UTC'});
const formatBytes = new Intl.NumberFormat('en');

function Package({release, label}: {release: Release; label: string}) {
  const publication = release.publication;
  const platform = platformLabels[release.platform].name;
  return <article className="project-package" data-publication={publication ? 'public' : 'held'}>
    <header className="project-package-heading">
      <div><p className="project-meta">{label}</p><h3>{release.version}</h3></div>
      <Status>{channels[release.channel]}</Status>
    </header>
    <p className="project-package-target">{release.minimumOs} · {release.architectures.join(' / ')}</p>
    {publication && <time dateTime={publication.date}>Released {formatDate.format(new Date(publication.date))}</time>}
    <p>{release.verification}</p>
    {!!release.knownIssues.length && <details className="project-package-details">
      <summary>Known limitations</summary>
      <ul>{release.knownIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
    </details>}
    <details className="project-package-details">
      <summary>Package details and checksum</summary>
      <dl>
        <dt>File</dt><dd>{release.assetFilename}</dd>
        <dt>Size</dt><dd>{(release.bytes / 1024 ** 2).toFixed(1)} MiB · {formatBytes.format(release.bytes)} bytes</dd>
        <dt>Application ID</dt><dd>{release.applicationId}</dd>
        {release.versionCode !== null && <><dt>Version code</dt><dd>{release.versionCode}</dd></>}
        {release.debianVersion && <><dt>Debian package version</dt><dd>{release.debianVersion}</dd></>}
        <dt>SHA-256</dt><dd><code>{release.sha256}</code></dd>
        {release.signerSha256 && <><dt>Signing certificate SHA-256</dt><dd><code>{release.signerSha256}</code></dd></>}
      </dl>
    </details>
    {publication && <>
      <p>{release.installation}</p>
      <div className="project-actions">
        <a href={publication.downloadUrl} className="project-button project-button-primary" data-release-download
          aria-label={`Download Orbit ${platform} ${release.version}`}><Download aria-hidden="true" size={17}/>Download</a>
        <ProjectLink href={publication.notesUrl} className="project-text-link">Release notes</ProjectLink>
        <ProjectLink href={publication.checksumsUrl} className="project-text-link">SHA256SUMS</ProjectLink>
        {repository && release.source.commit &&
          <ProjectLink href={`${repository.url}/tree/${release.source.commit}`} className="project-text-link">Release source</ProjectLink>}
      </div>
    </>}
  </article>;
}

function PlatformCard({platform, releases}: {platform: typeof releasePlatforms[number]; releases: ReleaseSelection}) {
  const info = platformLabels[platform];
  const available = [releases.recommended, releases.experimental, ...releases.previous].some(release => release?.publication);
  const prior = releases.previous.filter(release => release.publication);
  return <section id={platform} data-download-platform={platform} className="project-download-card" aria-labelledby={`${platform}-label`}>
    <header className="project-download-heading"><ProjectIcon name={info.icon} size={24}/><h2 id={`${platform}-label`}>{info.name}</h2></header>
    {(!available || releases.recommended && !releases.recommended.publication) &&
      <div className="project-download-state"><strong>{available ? 'Recommended download pending' : 'Public download unavailable'}</strong>
        <p>{releases.availabilityNote}</p></div>}
    {releases.recommended && <Package release={releases.recommended}
      label={releases.recommended.publication ? 'Recommended download' : 'Recommended candidate'}/>}
    {releases.experimental && <Package release={releases.experimental}
      label={releases.experimental.publication ? 'Latest experimental download' : 'Latest experimental candidate'}/>}
    {!!prior.length && <div className="project-previous-releases">
      <h3>Previous compatible releases</h3>
      {prior.map(release => <Package key={release.id} release={release} label="Recovery release"/>)}
    </div>}
  </section>;
}

export default function Downloads() {
  return <div className="project-frame project-subpage project-downloads">
    <PageIntro title="Download Orbit" description="Choose the app for your device, or open the web player to use Orbit in your browser."/>
    <div className="project-actions project-download-intro-actions">
      <LaunchLink label="Open web player"/>
      <GuideLink href="/docs#installation">Installation guide</GuideLink>
      <SourceLink/>
    </div>
    <nav className="project-download-nav" aria-label="Download platforms">
      {releasePlatforms.map(platform => <ProjectLink key={platform} href={`#${platform}`}>
        {platformLabels[platform].name}
      </ProjectLink>)}
    </nav>
    <div className="project-download-grid">
      {releasePlatforms.map(platform => <PlatformCard key={platform} platform={platform} releases={platformReleases[platform]}/>)}
    </div>
    <section className="project-page-section project-download-help" aria-labelledby="download-help">
      <h2 id="download-help">Using Orbit</h2>
      <p>Use your own media or connect compatible sources. Third-party accounts, terms and fees depend on the services you choose.</p>
      <div className="project-actions">
        <ProjectLink href="/features#gallery" className="project-text-link">View app screenshots</ProjectLink>
        <ProjectLink href={repository?.contributing ?? '/about#contribute'} className="project-text-link">Contribute to Orbit</ProjectLink>
        <ProjectLink href={repository?.issues ?? `mailto:${supportAddress}?subject=Orbit%20bug%20report`} className="project-text-link">Report a bug</ProjectLink>
        <ProjectLink href="/security" className="project-text-link">Security and support</ProjectLink>
      </div>
    </section>
  </div>;
}
