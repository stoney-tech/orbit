export const interfaceKey = 'orbit-interface-mode-v1';
export const interfaceChangeEvent = 'orbit-interface-change';
export type InterfaceMode = 'desktop'|'tv';

export function readInterfaceMode():InterfaceMode {
 try {return localStorage.getItem(interfaceKey) === 'tv' ? 'tv' : 'desktop';}
 catch {return 'desktop';}
}

export function applyInterfaceMode(mode:InterfaceMode) {
 document.documentElement.dataset.orbitInterface = mode;
}
