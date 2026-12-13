'use client';

import {usePathname} from 'next/navigation';
import OrbitAppBackgroundRuntime from './orbit-app-background-runtime';

export default function OrbitAppBackground() {
 const pathname = usePathname();
 return <OrbitAppBackgroundRuntime workspace={pathname?.split('/')[1] || 'welcome'}/>;
}
