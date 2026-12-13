type Settings={APPLE_MUSIC_TEAM_ID?:string;APPLE_MUSIC_KEY_ID?:string;APPLE_MUSIC_PRIVATE_KEY?:string};
const encode=(value:Uint8Array)=>btoa(String.fromCharCode(...value)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const json=(value:unknown)=>encode(new TextEncoder().encode(JSON.stringify(value)));
export function appleConfigured(settings:Settings){return !!(settings.APPLE_MUSIC_TEAM_ID&&settings.APPLE_MUSIC_KEY_ID&&settings.APPLE_MUSIC_PRIVATE_KEY);}
export async function appleDeveloperToken(settings:Settings,origin:string,now=Math.floor(Date.now()/1000)){
 if(!appleConfigured(settings))throw Error('Apple Music is not configured');
 const pem=settings.APPLE_MUSIC_PRIVATE_KEY!.replace(/\\n/g,'\n').replace(/-----[^-]+-----/g,'').replace(/\s/g,'');
 const bytes=Uint8Array.from(atob(pem),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey('pkcs8',bytes,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const content=json({alg:'ES256',kid:settings.APPLE_MUSIC_KEY_ID})+'.'+json({iss:settings.APPLE_MUSIC_TEAM_ID,iat:now-30,exp:now+3600,origin:[origin]});
 const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(content));
 return {token:content+'.'+encode(new Uint8Array(signature)),expires:now+3600};
}
