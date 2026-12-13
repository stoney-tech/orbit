'use client';
import {useEffect} from 'react';import {previewTheme,readTheme} from './theme';
export default function ThemeRuntime(){useEffect(()=>{const apply=()=>previewTheme(readTheme());apply();window.addEventListener('storage',apply);window.addEventListener('orbit-liquid-change',apply);return()=>{window.removeEventListener('storage',apply);window.removeEventListener('orbit-liquid-change',apply);};},[]);return null;}
