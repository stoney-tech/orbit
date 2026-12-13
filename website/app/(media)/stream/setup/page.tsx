import type {Metadata} from 'next';
import StreamSetup from '../../../stream/setup/stream-setup';
import '../../../settings/settings.css';
import '../../../stream/setup/setup.css';

export const metadata:Metadata = {
 title:'Set up Orbit · Orbit Media',
 referrer:'same-origin',
};

export default function StreamSetupPage() {
 return <StreamSetup/>;
}
