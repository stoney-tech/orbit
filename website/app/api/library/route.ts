import {getLibrary} from '../../../lib/library';
export const dynamic='force-dynamic';
export async function GET(request:Request){return Response.json(await getLibrary(request),{headers:{'Cache-Control':'no-store'}});}
