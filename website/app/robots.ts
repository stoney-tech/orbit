import type {MetadataRoute} from 'next';
import {siteURL} from '@/lib/project/config';

export default function robots(): MetadataRoute.Robots {
  return {rules:{userAgent:'*', allow:'/', disallow:['/api/','/app','/music','/stream','/settings','/account-sync','/connect','/apple-music']},
    sitemap:new URL('/sitemap.xml', siteURL).href};
}
