import {env} from 'cloudflare:workers';
import {sameOrigin,session} from './accounts';
export async function downloadOwner(request:Request){const user=await session(request);if(!user)return null;const owner=await env.DB!.prepare("SELECT id FROM orbit_owner_claim WHERE id='owner' AND user_id=?").bind(user.id).first();return owner?user:null;}
export async function requireDownloadOwner(request:Request){if(request.method!=='GET'&&request.method!=='HEAD'&&!sameOrigin(request))return new Response(null,{status:403});if(await downloadOwner(request))return null;return Response.json({error:'YouTube downloading is available only on the owner profile.'},{status:403,headers:{'Cache-Control':'no-store'}});}
