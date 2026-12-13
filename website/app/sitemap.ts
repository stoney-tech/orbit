import type {MetadataRoute} from 'next';
import {siteURL} from '@/lib/project/config';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/about', '/features', '/downloads', '/plugins', '/roadmap', '/docs', '/docs/plugin-sdk',
    '/licenses', '/attributions', '/privacy', '/terms', '/services', '/security'].map(path => ({url:new URL(path, siteURL).href}));
}
