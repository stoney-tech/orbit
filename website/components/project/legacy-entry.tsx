'use client';

import {useEffect} from 'react';

export default function LegacyEntry() {
  useEffect(() => {
    const {hash, search} = window.location;
    const fragment = new URLSearchParams(hash.slice(1));
    const standalone = matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & {standalone?:boolean}).standalone === true;
    if (standalone || fragment.has('setup') || fragment.has('reset')) window.location.replace(`/app${search}${hash}`);
  }, []);
  return null;
}
