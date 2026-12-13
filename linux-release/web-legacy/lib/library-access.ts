import {sameOrigin,session} from './accounts';
export async function requireMediaAccount(request:Request):Promise<Response|null>{
 if(request.method!=='GET'&&request.method!=='HEAD'&&!sameOrigin(request))return new Response(null,{status:403});
 if(await session(request))return null;
 return Response.json({error:'Sign in to manage your own media.'},{status:401,headers:{'Cache-Control':'no-store'}});
}
