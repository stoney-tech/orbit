'use client';

import {useEffect} from 'react';
import {previewTheme,readTheme} from './theme';
import {applyInterfaceMode,interfaceChangeEvent,readInterfaceMode} from '../interface-preferences';
import {mountOrbitRGB} from './live-accent';
import {mountOrbitMotion} from '../orbit-motion';
import './live-accent.css';

export default function ThemeRuntime() {
 useEffect(() => {
  const applyTheme = () => previewTheme(readTheme());
  const applyInterface = () => applyInterfaceMode(readInterfaceMode());
  const sync = () => {applyTheme();applyInterface();};
  sync();
  const stopRGB=mountOrbitRGB();
  const stopMotion=mountOrbitMotion();
  window.addEventListener('storage',sync);
  window.addEventListener('orbit-liquid-change',applyTheme);
  window.addEventListener(interfaceChangeEvent,applyInterface);
  return () => {
   stopRGB();
   stopMotion();
   window.removeEventListener('storage',sync);
   window.removeEventListener('orbit-liquid-change',applyTheme);
   window.removeEventListener(interfaceChangeEvent,applyInterface);
  };
 },[]);
 return null;
}
