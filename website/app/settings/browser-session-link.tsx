'use client';

import {useRouter} from 'next/navigation';
import type {ComponentProps} from 'react';

type Props = Omit<ComponentProps<'a'>, 'href'> & {href: `/${string}`};

/** Use the App Router directly to preserve tab memory across Orbit screens. */
export default function BrowserSessionLink({href,onClick,...props}: Props) {
 const router = useRouter();
 return <a {...props} href={href} onClick={event => {
  onClick?.(event);
  const target = event.currentTarget.target;
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || (target && target !== '_self') ||
      event.currentTarget.hasAttribute('download')) return;
  const url = new URL(event.currentTarget.href);
  if (url.origin !== window.location.origin) return;
  event.preventDefault();
  router.push(href);
 }}/>;
}
