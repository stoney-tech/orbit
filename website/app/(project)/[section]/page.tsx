import {notFound} from 'next/navigation';
import {About, Attributions, Docs, Features, Licenses, Plugins, Privacy, Roadmap, Security, Services, Terms} from '@/components/project/pages';
import {projectMetadata} from '@/lib/project/metadata';

const pages = {
  about: {view:About, title:'About Orbit', description:'Learn about Orbit’s independent media-center project and how you can contribute.'},
  features: {view:Features, title:'Features', description:'Explore Orbit’s music and video libraries, visualizers, Drive Mode, settings, and real application screenshots.'},
  plugins: {view:Plugins, title:'Plugins', description:'See available Orbit integrations, their capabilities, and platform compatibility.'},
  roadmap: {view:Roadmap, title:'Roadmap', description:'The available, experimental, and planned parts of Orbit’s development roadmap.'},
  docs: {view:Docs, title:'Documentation', description:'Learn to install, set up and customize Orbit, or develop a plugin.'},
  licenses: {view:Licenses, title:'Open-source licenses', description:'Project license status and third-party license texts for Orbit.'},
  attributions: {view:Attributions, title:'Attributions and credits', description:'The projects and services that help power Orbit.'},
  privacy: {view:Privacy, title:'Privacy Policy', description:'How Orbit processes device, account, and provider data.'},
  terms: {view:Terms, title:'Terms of Use', description:'Terms for using Orbit with authorized media.'},
  services: {view:Services, title:'Third-party services', description:'The optional external services and providers Orbit can use.'},
  security: {view:Security, title:'Security Policy', description:'Report security and privacy issues to Orbit.'},
};
type Props = {params:Promise<{section:string}>};

function getPage(section: string) {
  if (!Object.hasOwn(pages, section)) notFound();
  return pages[section as keyof typeof pages];
}

export function generateStaticParams() {
  return Object.keys(pages).map(section => ({section}));
}

export async function generateMetadata({params}: Props) {
  const {section} = await params;
  const page = getPage(section);
  return projectMetadata(`/${section}`, page.title, page.description);
}

export default async function ProjectSection({params}: Props) {
  const {section} = await params;
  const {view: View} = getPage(section);
  return <div className="project-frame project-subpage"><View/></div>;
}
