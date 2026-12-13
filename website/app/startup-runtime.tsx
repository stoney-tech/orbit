'use client';

import {usePathname} from 'next/navigation';
import {useEffect} from 'react';
import {recordStartupDestination,startupRouteDestination} from './startup-preferences';

export default function StartupRuntime() {
 const pathname = usePathname();
 useEffect(() => {
  if (!pathname) return;
  const destination = startupRouteDestination(pathname,window.location.search);
  if (destination) recordStartupDestination(destination);
 },[pathname]);
 return null;
}
