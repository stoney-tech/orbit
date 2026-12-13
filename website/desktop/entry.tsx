import DesktopShell from './shell';
import Controller from './controller';
import React from 'react';import {createRoot} from 'react-dom/client';import ThemeRuntime from '../app/glass/runtime';import {installNativeFetch,native} from './bridge';
import '../app/globals.css';import '../app/orbit.css';import '../app/uploads.css';import '../app/launcher.css';import '../app/audio-theme.css';import '../app/refinements.css';import '../app/community.css';import '../app/glass-surfaces.css';
installNativeFetch();native().onLibraryChange(()=>window.dispatchEvent(new Event('orbit-library-change')));document.body.dataset.desktop='true';document.body.classList.add('orbit-theme');
document.addEventListener('dragover',e=>e.preventDefault());document.addEventListener('drop',e=>{e.preventDefault();if(e.dataTransfer?.files.length)void native().importDropped([...e.dataTransfer.files]).then(()=>window.dispatchEvent(new Event('orbit-library-change')));});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(document.fullscreenElement){e.preventDefault();void document.exitFullscreen();}else window.dispatchEvent(new Event('orbit-back'));}});
createRoot(document.getElementById('root')!).render(<><ThemeRuntime/><Controller/><DesktopShell/></>);

import '../app/glass/glass.css';
