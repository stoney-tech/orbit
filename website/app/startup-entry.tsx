'use client';

import {useRouter} from 'next/navigation';
import {useEffect} from 'react';
import {rememberedLocal} from './local-media';
import {readStartup,startupDestination} from './startup-preferences';
import {readSetupDraft,streamSetupComplete} from './stream/setup/state';

export default function StartupEntry() {
 const router = useRouter();
 useEffect(() => {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  if (fragment.has('setup') || fragment.has('reset')) {
   router.replace('/music' + window.location.hash);
   return;
  }
  const preference = readStartup();
  const destination = startupDestination(preference);
  if (readSetupDraft() !== null) {
   router.replace('/stream/setup');
   return;
  }
  if (preference.mode !== 'last' || preference.lastDestination || streamSetupComplete() ||
      rememberedLocal('audio').length || rememberedLocal('video').length) {
   router.replace(destination.href);
   return;
  }

  // An existing signed-in account may be opening Orbit in a fresh browser profile.
  const controller = new AbortController();
  void fetch('/api/account',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3000)])})
   .then(async response => {
    if (!response.ok) return false;
    const account = await response.json() as {user?:{id?:string}}|null;
    return Boolean(account?.user?.id);
   })
   .catch(() => false)
   .then(existing => {
    if (!controller.signal.aborted) router.replace(existing ? destination.href : '/stream/setup');
   });
  return () => controller.abort();
 },[router]);
 return <p className="orbit-music-loading" role="status">Opening Orbit…</p>;
}
