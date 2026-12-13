import {findTrack} from '../../../../lib/library';
import {streamTrack} from '../../../../lib/audio-stream';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){const {id}=await params;return streamTrack(request,id,await findTrack(id,false,request));}
export const HEAD=GET;
