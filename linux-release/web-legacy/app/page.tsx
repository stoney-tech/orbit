import Launcher from './launcher';
import {getLibrary} from '../lib/library';
export const dynamic='force-dynamic';
export default async function Home(){return <Launcher tracks={await getLibrary()} canUpload={false}/>;}
