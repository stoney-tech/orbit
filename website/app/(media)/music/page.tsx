import {MusicRouteData} from '../../persistent-music';
import {getLibrary} from '../../../lib/library';
export const dynamic='force-dynamic';
export default async function Home(){return <MusicRouteData tracks={await getLibrary()}/>;}
