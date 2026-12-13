import OrbitLogo from '../orbit-logo';
import Gallery from '@/components/project/gallery';
import LegacyEntry from '@/components/project/legacy-entry';
import {DownloadLink, GuideLink, LaunchLink, ProjectIcon, ProjectLink, SourceLink} from '@/components/project/site';
import {description, projectLicense, repository, siteURL, tagline} from '@/lib/project/config';
import {projectMetadata} from '@/lib/project/metadata';
import {screenshots} from '@/lib/project/screenshots';

export const metadata = {...projectMetadata('/', `Orbit — ${tagline}`, description), title:{absolute:`Orbit — ${tagline}`}};

const preview = screenshots.filter(image => image.id === 'desktop-music' || image.id === 'web-stream');
const homeFeatures = [
  {name:'Music that moves with you', icon:'music', text:'Play music from your device, organize your library, and rediscover it through three audio visualizers.', href:'/features#music'},
  {name:'Pick up where you left off', icon:'film', text:'Browse movie and series details, choose an episode, and return from Continue Watching.', href:'/features#stream'},
  {name:'Connect the sources you choose', icon:'puzzle', text:'Bring in personal media servers and compatible providers through optional integrations.', href:'/plugins'},
] as const;

export default function ProjectHome() {
  const app = {
    '@context':'https://schema.org', '@type':'SoftwareApplication', '@id':new URL('/#orbit', siteURL).href,
    name:'Orbit', applicationCategory:'MultimediaApplication', operatingSystem:'Web browser', description,
    url:siteURL.href, offers:{'@type':'Offer', price:'0', priceCurrency:'USD'},
    ...(repository ? {sameAs:repository.url} : {}),
    ...(projectLicense ? {license:repository?.license} : {}),
  };
  return <>
    <LegacyEntry/>
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(app).replace(/</g, '\\u003c')}}/>
    <section className="project-hero" aria-labelledby="project-hero-title">
      <div className="project-frame project-hero-grid">
        <div className="project-hero-copy">
          <h1 id="project-hero-title">Your media.<br/><span>Your universe.</span></h1>
          <p>A free media center for music, movies, TV, and personal libraries. Play your own files, connect a media server, and add the integrations you use.</p>
          <div className="project-actions"><DownloadLink/><SourceLink/><LaunchLink label="Launch Web Player" subtle/></div>
          <p className="project-project-note">{projectLicense ? 'Free. Open source. Expandable. Independent.' : 'Free. Expandable. Independent.'}</p>
        </div>
        <div className="project-hero-visual" aria-hidden="true">
          <div className="project-orbit-rings"/>
          <div className="project-orbit-aurora"/>
          <div className="project-orb"><OrbitLogo/></div>
        </div>
      </div>
    </section>

    <section className="project-frame project-section project-preview" id="features">
      <div className="project-section-heading">
        <div><h2>Music, movies, and TV.</h2><p>Browse your library and get back to what you were playing.</p></div>
        <ProjectLink href="/features#gallery" className="project-button project-button-outline">Explore screenshots</ProjectLink>
      </div>
      <Gallery items={preview} highlight/>
      <div className="project-home-features">
        {homeFeatures.map(feature => <article key={feature.href}>
          <ProjectIcon name={feature.icon}/><h3><ProjectLink href={feature.href}>{feature.name}</ProjectLink></h3><p>{feature.text}</p>
        </article>)}
      </div>
    </section>

    <section className="project-section project-about-band" id="about">
      <div className="project-frame project-split">
        <div><h2>Your library, on your terms.</h2><ProjectLink href="/about" className="project-text-link">About Orbit</ProjectLink></div>
        <div><p>Play local files without an Orbit account, or pair with a computer that hosts your media. Orbit also connects to compatible personal servers like Jellyfin.</p>
          <p>No advertisements. No mandatory subscriptions. Your media, your way.</p>
          <ProjectLink href="/about#client-and-server" className="project-text-link">Explore Orbit Client and Server</ProjectLink></div>
      </div>
    </section>

    <section className="project-frame project-section project-community" id="community">
      <div><h2>Built for everyone.</h2><p>Bring a bug report, a translation, a theme, or an idea for a plugin. Test on the devices and libraries you use every day.</p></div>
      <div className="project-actions"><ProjectLink href="/about#contribute" className="project-button project-button-primary">Get involved</ProjectLink><GuideLink>Read the docs</GuideLink></div>
    </section>
  </>;
}
