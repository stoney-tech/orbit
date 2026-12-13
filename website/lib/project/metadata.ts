import type {Metadata} from 'next';
import {siteURL} from './config';

export function projectMetadata(path: string, title: string, description: string): Metadata {
  const url = new URL(path, siteURL);
  return {
    title,
    description,
    alternates: {canonical: url},
    openGraph: {type:'website', siteName:'Orbit', url, title, description,
      images:[{url:'/project/orbit-social.jpg', width:1200, height:630, alt:'Orbit and its illuminated glass-and-metal orb'}]},
    twitter: {card:'summary_large_image', title, description, images:['/project/orbit-social.jpg']},
  };
}
