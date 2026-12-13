import type {Metadata, Viewport} from 'next';
import ThemeRuntime from '../glass/runtime';
import {ProjectFooter, ProjectHeader} from '@/components/project/site';
import {description, siteURL, tagline} from '@/lib/project/config';
import './project.css';

export const metadata: Metadata = {
  metadataBase: siteURL,
  title: {default: `Orbit — ${tagline}`, template:'%s | Orbit'},
  description,
  icons:{icon:'/orbit-brand-96.png', apple:'/orbit-brand-180.png'},
  referrer:'strict-origin-when-cross-origin',
};

export const viewport: Viewport = {width:'device-width', initialScale:1, themeColor:'#090e13'};

export default function ProjectLayout({children}: {children:React.ReactNode}) {
  return <html lang="en"><body className="orbit-project">
    <ThemeRuntime/>
    <a className="project-skip-link" href="#main-content">Skip to content</a>
    <ProjectHeader/>
    <main id="main-content">{children}</main>
    <ProjectFooter/>
  </body></html>;
}
