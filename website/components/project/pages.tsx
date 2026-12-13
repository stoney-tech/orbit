import Gallery from './gallery';
import {GithubIcon, GuideLink, PageIntro, ProjectIcon, ProjectLink, Status} from './site';
import {features, guides, integrations, roadmap} from '@/lib/project/content';
import {copyrightAddress, projectLicense, repository, repositoryFile, securityAddress, supportAddress} from '@/lib/project/config';
import {screenshots} from '@/lib/project/screenshots';
import attributions from '@/lib/universal-media/catalogue/orbit-attributions.json';

const contact = `mailto:${supportAddress}`;

export function About() {
  return <>
    <PageIntro title="About Orbit" description="An independent home for the media you already have and the sources you choose."/>
    <section className="project-page-section project-split">
      <div><h2>You control your media library</h2></div>
      <div className="project-prose"><p>Orbit brings music, movies, and television together in one customizable media center. It takes inspiration from the flexibility of open-source media software and has its own interface and architecture.</p>
        <p>Orbit is committed to free downloads and open-source development, with no ads, locked premium features, or mandatory subscriptions. Local playback requires no Orbit account or centralized server. You decide which services to connect, and those services may have their own fees, accounts, or usage requirements.</p></div>
    </section>
    <section className="project-page-section" id="client-and-server" aria-labelledby="client-and-server-title">
      <h2 id="client-and-server-title">Orbit Client and Server</h2>
      <div className="project-roadmap">
        <article className="project-prose" id="client"><ProjectIcon name="monitor"/>
          <h3>Orbit Client</h3>
          <p>Play local music and video, organize playlists, save media for offline playback where supported, and customize the interface and visualizers. Optional integrations connect to personal media services like Jellyfin.</p>
          <ProjectLink href="/app" className="project-text-link">Launch the web player</ProjectLink>
        </article>
        <article className="project-prose" id="server"><ProjectIcon name="server"/>
          <h3>Orbit Server</h3>
          <p>The desktop host can index a personal library and let authorized clients browse and stream music and video. It currently listens on the same computer. HTTPS device pairing and revocation control library access.</p>
          <p>A separate paired-computer relay can serve compatible media to the hosted web player while the authorized computer stays online. Windows release packaging is in development.</p>
          <ProjectLink href="/docs#hosting" className="project-text-link">Server setup and pairing</ProjectLink>
        </article>
      </div>
    </section>
    <section className="project-page-section" id="source"><h2>{repository ? 'Source code and GitHub' : 'Source release status'}</h2>
      <div className="project-notice">
        {repository ? <><p>Orbit’s official repository hosts the source, releases, and issue tracker.</p>
          <div className="project-actions"><ProjectLink href={repository.url} className="project-button project-button-outline"><GithubIcon/>View on GitHub</ProjectLink>
            <ProjectLink href={repository.releases} className="project-text-link">Releases</ProjectLink>
            <ProjectLink href={repository.issues} className="project-text-link">Issues</ProjectLink>
            {repository.discussions && <ProjectLink href={repository.discussions} className="project-text-link">Discussions</ProjectLink>}
          </div></> : <><h3>Open-source release in preparation</h3><p>The official source repository and license will be linked here when they are published.</p></>}
      </div>
    </section>
    <section className="project-page-section project-split" id="contribute">
      <div><h2>{repository ? 'Built for everyone. Developed in the open.' : 'Built for everyone.'}</h2><p>Participation is open to anyone with an idea or a device to test.</p></div>
      <div className="project-prose">
        <ul><li>Contribute code and improve documentation.</li><li>Report bugs and suggest features.</li><li>Develop plugins or create themes.</li><li>Help test supported devices and submit translations.</li></ul>
        <p>For a bug report, include your platform, Orbit version, the steps to reproduce, and what you expected.</p>
        <div className="project-actions">
          {repository?.contributing && <ProjectLink href={repository.contributing} className="project-button project-button-outline">Contribution guidelines</ProjectLink>}
          <ProjectLink href={repository?.issues ?? `${contact}?subject=Orbit%20feedback`} className="project-button project-button-outline">Send feedback</ProjectLink>
          <ProjectLink href="/docs/plugin-sdk" className="project-text-link">Plugin SDK</ProjectLink>
        </div>
      </div>
    </section>
  </>;
}

export function Features() {
  return <>
    <PageIntro title="Orbit features" description="Play personal media, customize how it looks, and extend Orbit with the sources you use."/>
    <section className="project-feature-index" aria-label="Feature overview">
      {features.map(feature => <article key={feature.id} id={feature.id}>
        <div className="project-feature-icon"><ProjectIcon name={feature.icon}/></div>
        <div><h2>{feature.name}</h2><p>{feature.copy}</p>
          {'evidence' in feature
            ? <a href={`#capture-${feature.evidence}`} className="project-text-link">See screenshot</a>
            : <ProjectLink href={feature.href} className="project-text-link">Explore the server</ProjectLink>}</div>
      </article>)}
    </section>
    <section className="project-page-section" id="gallery"><div className="project-section-heading"><div><h2>Screenshot gallery</h2>
      <p>Captured in running Orbit builds using demo media. Select a screenshot to see it at a larger size.</p></div></div>
      <Gallery items={screenshots}/>
    </section>
  </>;
}

export function Plugins() {
  return <>
    <PageIntro title="Plugins and integrations" description="Connect your library, providers, and personal media server through optional integrations."/>
    <section className="project-page-section project-split">
      <div><h2>Start with the sources you use</h2></div>
      <div className="project-prose"><p>Trusted built-in adapters use a versioned plugin interface. In the Android and Linux beta builds, open Settings → Plugins to enable an integration, review its permissions, or test your connection.</p>
        <p>Linux supports signed local packages that configure the bundled library adapter. Repository browsing and additional provider adapters are in development.</p>
        <GuideLink href="/docs/plugin-sdk">Read the plugin SDK</GuideLink></div>
    </section>
    <section className="project-page-section"><h2>Compatibility</h2>
      <ul className="project-integration-list">
        {integrations.map(item => <li key={item.name}><div><p className="project-meta">{item.group}</p><h3>{item.name}</h3>
          <p>{item.detail}</p><p className="project-meta">{item.platforms}</p></div><Status>{item.status}</Status></li>)}
      </ul>
    </section>
  </>;
}

export function Roadmap() {
  return <>
    <PageIntro title="Roadmap" description="See what you can use today and what the project is working toward."/>
    <div className="project-roadmap">{roadmap.map(group => <section key={group.status}>
      <h2>{group.status}</h2><dl>{group.items.map(([title, text]) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>
    </section>)}</div>
  </>;
}

export function Docs() {
  const readme = repositoryFile('README.md');
  const streamGuide = repositoryFile('docs/orbit-stream.md');
  return <>
    <PageIntro title="Documentation" description="Get started, set up your library, and connect the services you use."/>
    <div className="project-doc-layout">
      <nav aria-label="Documentation contents"><ul>{guides.map(guide => <li key={guide.id}><a href={`#${guide.id}`}>{guide.title}</a></li>)}
        <li><ProjectLink href="/docs/plugin-sdk">Plugin development</ProjectLink></li></ul></nav>
      <div className="project-doc-content">{guides.map(guide => <section key={guide.id} id={guide.id}>
        <h2>{guide.title}</h2><p>{guide.copy}</p>
        {guide.id === 'getting-started' && <ProjectLink href="/app" className="project-text-link">Launch the web player</ProjectLink>}
        {guide.id === 'installation' && <ProjectLink href="/downloads" className="project-text-link">Find a release</ProjectLink>}
        {guide.id === 'troubleshooting' && streamGuide && <ProjectLink href={streamGuide} className="project-text-link">Stream setup guide</ProjectLink>}
        {guide.id === 'building' && readme && <ProjectLink href={readme} className="project-text-link">Repository README</ProjectLink>}
      </section>)}
      <section><h2>Plugin development</h2><p>Read the version 1 contract, inspect the example, and use the validation workflow.</p>
        <ProjectLink href="/docs/plugin-sdk" className="project-text-link">Plugin SDK</ProjectLink></section></div>
    </div>
  </>;
}

export function Licenses() {
  const webNotices = [
    ['React', 'MIT', 'react'], ['Vinext', 'MIT', 'vinext'], ['Lucide', 'ISC and MIT notices for Feather-derived icons', 'lucide'],
    ['hls.js', 'Player dependency notices', 'hls-js'], ['dash.js', 'BSD-3-Clause', 'dash-js'],
  ] as const;
  return <>
    <PageIntro title="Open-source licenses" description="Orbit’s project license status and the license texts for components used on this website."/>
    <section className="project-page-section project-prose"><h2>Orbit</h2>
      {projectLicense ? <p>Orbit is distributed under {projectLicense}. See the project’s published license and notices for details.</p>
        : <p>Orbit’s project license and distribution notices will be published with the public source release.</p>}
      <div className="project-actions">
        {repository?.license && <ProjectLink href={repository.license} className="project-text-link">LICENSE</ProjectLink>}
        {repository?.notice && <ProjectLink href={repository.notice} className="project-text-link">NOTICE</ProjectLink>}
      </div>
    </section>
    <section className="project-page-section"><h2>Web license texts</h2>
      <ul className="project-integration-list">{webNotices.map(([title, license, file]) => <li key={file}>
        <div><h3>{title}</h3><p>{license}</p></div><a className="project-text-link" href={`/project/licenses/${file}.txt`}>License text<span className="project-sr-only"> for {title}</span></a>
      </li>)}</ul>
    </section>
    <section className="project-page-section project-prose" id="attributions"><h2>Distribution notices</h2>
      <p>Release-specific notices and any required corresponding source belong with their respective packages.</p>
      <ProjectLink href="/attributions" className="project-text-link">Attributions and credits</ProjectLink>
    </section>
  </>;
}

export function Attributions() {
  return <>
    <PageIntro title="Attributions and credits" description="The software, artwork, and services used by Orbit. Each project retains its own licensing and terms."/>
    <section className="project-page-section"><h2>Third-party components and services</h2>
      <ul className="project-integration-list">
        {attributions.map(entry => <li key={entry.name}><div><h3>{entry.name}</h3><p>{entry.license}. {entry.note}</p>
          <p className="project-meta">{entry.platforms.join(' · ')}</p></div><a className="project-text-link" href={entry.url}>Upstream reference<span className="project-sr-only"> for {entry.name}</span></a></li>)}
        <li><div><h3>GitHub mark</h3><p>GitHub’s Invertocat identifies links to GitHub information.</p></div><a href="https://brand.github.com/foundations/logo" className="project-text-link">GitHub brand credits</a></li>
      </ul>
    </section>
    <section className="project-page-section project-prose"><h2>Metadata and artwork</h2>
      <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      <p>The project site uses system fonts and Orbit’s mark. Screenshots show Orbit with demo media. Media providers and library owners retain their rights in the artwork and metadata they supply.</p>
      <ProjectLink href="/licenses">Open-source licenses</ProjectLink>
    </section>
  </>;
}

export function Privacy() {
  return <>
    <PageIntro title="Privacy Policy" description="How Orbit handles data when you browse, play media, or choose to connect a service."/>
    <div className="project-prose project-policy">
      <p className="project-notice">Draft policy. Hosting and distribution details are subject to release review.</p>
      <section><h2>Project website</h2><p>The project pages work without signing in. The website and its hosting provider process standard request information to serve pages and keep the service running. The project pages use locally stored Orbit appearance preferences. The Downloads page requests public release metadata from GitHub after a repository is configured.</p></section>
      <section><h2>Files and preferences</h2><p>Orbit can store library references, artwork caches, interface choices, playlists, and playback progress on your device or in browser storage. If you select a file or grant folder access, Orbit can read the requested media and write to a destination you authorize. Web offline playback and saved downloads use storage available to the browser.</p></section>
      <section><h2>Accounts, uploads, and sync</h2><p>Optional hosted account features can store profile and library details, watchlists, and synced preferences. Uploaded media and artwork are private by default. The signed-in owner can choose to share eligible items. Authorized paired devices can request media or library records through the configured connection, and owners can revoke device access.</p></section>
      <section><h2>Providers and credentials</h2><p>When you configure a provider, Orbit uses the corresponding credentials and sends the searches, identifiers, and media requests needed for that action. Requests may go directly to the selected provider or through an Orbit service or paired relay appropriate for that platform. Provider policies apply to their processing.</p>
        <ProjectLink href="/services" className="project-text-link">Third-party services</ProjectLink></section>
      <section><h2>Your controls</h2><p>Use Orbit settings to manage provider connections, remove hosted uploads, and revoke paired devices. Clear local app or site data to remove preferences and browser-managed offline data from that device. Contact support with privacy, access, or deletion requests.</p><a href={contact}>{supportAddress}</a></section>
    </div>
  </>;
}

export function Terms() {
  return <>
    <PageIntro title="Terms of Use" description="Using Orbit with your media and your connected services."/>
    <div className="project-prose project-policy">
      <p className="project-notice">Draft terms for review before a public software release.</p>
      <section><h2>Media and access</h2><p>Orbit is designed to organize and play user-provided or otherwise authorized digital media. Use files, streams, accounts, and servers you have permission to access. Respect copyright, applicable laws, and any limits set by your provider.</p></section>
      <section><h2>Third-party rights</h2><p>Third-party content, artwork, metadata, trademarks, and software belong to their respective rights holders. Compatible integrations are governed by their own terms and are listed for interoperability.</p><ProjectLink href="/security#copyright">Report a copyright concern</ProjectLink></section>
      <section><h2>Costs and availability</h2><p>Orbit’s core functionality is free. Optional services may require their own accounts, fees, or subscriptions. Available playback and storage features depend on your device, browser, media format, and configured services.</p></section>
      <section><h2>Automotive use</h2><p>Keep your attention on driving. Video and immersive visualizers in Drive Mode are for passengers or use while safely parked. Follow applicable traffic laws.</p></section>
      <section><h2>Software terms</h2><p>The applicable software license and package notices govern redistribution and warranties. Contributors should confirm they have permission to submit their work and follow the repository’s contribution terms when available.</p><ProjectLink href="/licenses" className="project-text-link">Licenses and attributions</ProjectLink></section>
    </div>
  </>;
}

export function Services() {
  const services = [
    ['TMDB & other metadata providers', 'Configured catalogue services can receive title searches and identifiers and return metadata and artwork.'],
    ['Jellyfin & Kodi', 'These optional connections send library and playback requests to a server or installation you configure.'],
    ['User-configured providers', 'Optional providers receive the searches, identifiers, or requests needed for the features you use. Provider terms, fees, and account requirements vary.'],
    ['Apple Music', 'The optional web integration uses Apple Music’s authorization and playback capabilities where supported.'],
    ['IPTV & XMLTV', 'When you add a playlist or guide, Orbit uses the configured origin to retrieve channel and programme information.'],
    ['GitHub', 'Published repository and release links open GitHub. Downloads uses release information reviewed and stored with the project site.'],
  ];
  return <><PageIntro title="Third-party services" description="Understand which integrations can connect outside Orbit."/>
    <div className="project-prose project-policy">{services.map(([title, text]) => <section key={title}><h2>{title}</h2><p>{text}</p></section>)}</div>
  </>;
}

export function Security() {
  return <>
    <PageIntro title="Security Policy" description="Report possible security or privacy issues privately."/>
    <div className="project-prose project-policy">
      <section><h2>Report a vulnerability</h2><p>Include the affected version, platform, impact, and steps to reproduce. Remove access tokens, passwords, pairing codes, and private media from material you share.</p>
        <div className="project-actions"><a className="project-button project-button-outline" href={`mailto:${securityAddress}?subject=Orbit%20security%20report`}>Email Orbit security support</a>
          {repository?.security && <ProjectLink href={repository.security} className="project-text-link">Repository security policy</ProjectLink>}</div></section>
      <section id="copyright"><h2>Copyright complaints</h2><p>Identify the work, the page or item involved, and your relationship to the rights holder. Send contact information privately.</p><a href={`mailto:${copyrightAddress}?subject=Orbit%20copyright%20report`}>Email copyright support</a></section>
      <section><h2>Malicious plugins and community conduct</h2><p>Report the package name and version or describe the incident. Include a link to the affected material where practical.</p><a href={`mailto:${securityAddress}?subject=Orbit%20plugin%20or%20conduct%20report`}>Send a private report</a></section>
      <section><h2>Packages and permissions</h2><p>Use published release links and compare package checksums when available. Review the origin and requested permissions of integrations before enabling them.</p><ProjectLink href="/downloads" className="project-text-link">Published releases</ProjectLink></section>
    </div>
  </>;
}
