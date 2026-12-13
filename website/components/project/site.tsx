import {BookOpen, CarFront, CircuitBoard, Download, Film, Globe2, Menu, Monitor, Music2, Palette,
  Play, Puzzle, Server, Smartphone, Tablet, Tv, Waves, PanelsTopLeft} from 'lucide-react';
import type {ReactNode} from 'react';
import {projectLicense, repository, sourceHref, supportAddress} from '@/lib/project/config';
import {platforms} from '@/lib/project/content';

const menu = [['About','/about'], ['Features','/features'], ['Downloads','/downloads'], ['Plugins','/plugins'], ['Documentation','/docs'], ['Roadmap','/roadmap']] as const;
const sourceLabel = repository ? 'GitHub' : 'Source status';
const icons = {music:Music2, film:Film, wave:Waves, palette:Palette, car:CarFront, server:Server, puzzle:Puzzle,
  globe:Globe2, monitor:Monitor, phone:Smartphone, tablet:Tablet, tv:Tv, windows:PanelsTopLeft, board:CircuitBoard};

export function ProjectIcon({name, size = 20}: {name:keyof typeof icons; size?:number}) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" size={size} strokeWidth={1.65}/>;
}

export function ProjectLink({href, children, className}: {href:string; children:ReactNode; className?:string}) {
  return <a href={href} className={className}>{children}</a>;
}

export function GithubIcon() {
  return <img src="/project/github-mark.svg" className="project-github" width="18" height="18" alt="" aria-hidden="true"/>;
}

function Brand() {
  return <ProjectLink href="/" className="project-brand"><img src="/orbit-brand-96.png" width="40" height="40" alt=""/>Orbit</ProjectLink>;
}

export function LaunchLink({label = 'Launch Orbit', subtle = false}: {label?:string; subtle?:boolean}) {
  return <a href="/app" className={'project-button ' + (subtle ? 'project-button-quiet' : 'project-button-outline')}><Play size={16} aria-hidden="true"/>{label}</a>;
}

export function DownloadLink() {
  return <ProjectLink href="/downloads" className="project-button project-button-primary"><Download aria-hidden="true" size={19}/>Download Orbit</ProjectLink>;
}

export function SourceLink() {
  return <ProjectLink href={sourceHref} className="project-button project-button-outline">
    {repository && <GithubIcon/>}{repository ? 'Source on GitHub' : 'Source release status'}
  </ProjectLink>;
}

export function ProjectHeader() {
  return <header className="project-header"><div className="project-frame project-header-row">
    <Brand/>
    <nav className="project-desktop-nav" aria-label="Primary navigation">
      {menu.map(([label, href]) => <ProjectLink key={href} href={href}>{label}</ProjectLink>)}
    </nav>
    <div className="project-header-actions">
      <ProjectLink href={sourceHref} className="project-header-github">{repository && <GithubIcon/>}{sourceLabel}</ProjectLink>
      <LaunchLink/>
    </div>
    <details className="project-mobile-nav">
      <summary><Menu size={22} aria-hidden="true"/><span className="project-sr-only">Navigation menu</span></summary>
      <nav aria-label="Mobile navigation">
        {menu.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
        <a href={sourceHref}>{repository && <GithubIcon/>}{sourceLabel}</a>
        <LaunchLink/>
      </nav>
    </details>
  </div></header>;
}

const projectLinks = [['Downloads','/downloads'], ['Documentation','/docs'], ['Plugins','/plugins'], ['Roadmap','/roadmap'],
  [sourceLabel,sourceHref], ['Report a bug',repository?.issues ?? `mailto:${supportAddress}?subject=Orbit%20bug%20report`]] as const;
const legalLinks = [['Privacy Policy','/privacy'], ['Terms of Use','/terms'], ['Third-party Services','/services'],
  ['Licenses','/licenses'], ['Attributions','/attributions'], ['Security','/security']] as const;

export function ProjectFooter() {
  return <footer className="project-footer"><div className="project-frame">
    <div className="project-footer-main">
      <div><Brand/><p>Built for your media. Controlled by you.</p></div>
      <nav aria-label="Project links">{projectLinks.map(([label, href]) => <ProjectLink key={label} href={href}>{label}</ProjectLink>)}</nav>
      <nav aria-label="Policies and licensing">{legalLinks.map(([label, href]) => <ProjectLink key={href} href={href}>{label}</ProjectLink>)}</nav>
    </div>
    <p className="project-footer-caption">{projectLicense ? 'Free and open-source media software.' : 'Free media software. Open-source release in preparation.'}</p>
  </div></footer>;
}

export function PageIntro({title, description}: {title:string; description:string}) {
  return <header className="project-page-intro"><h1>{title}</h1><p>{description}</p></header>;
}

export function Status({children}: {children:string}) {
  return <span className="project-status" data-status={children.toLowerCase().replaceAll(' ', '-')}>{children}</span>;
}

export function PlatformList() {
  return <ul className="project-platforms">{platforms.map(platform => <li key={platform.name}>
    <ProjectIcon name={platform.icon} size={22}/>
    <div><h3>{platform.name}</h3><p>{platform.detail}</p></div>
    <div><Status>{platform.status}</Status>{'href' in platform && <ProjectLink href={platform.href}>Open web player</ProjectLink>}</div>
  </li>)}</ul>;
}

export function GuideLink({href = '/docs', children}: {href?:string; children:ReactNode}) {
  return <ProjectLink href={href} className="project-button project-button-outline"><BookOpen size={18} aria-hidden="true"/>{children}</ProjectLink>;
}
