import {publicText,youtubeResults,type SearchResult} from '../../../lib/provider-search';
import {parseMusicInput} from '../../../lib/music-input';
export const dynamic='force-dynamic';
const cache=new Map<string,{expires:number;results:SearchResult[]}>();
export async function GET(request:Request){
 const params=new URL(request.url).searchParams,query=(params.get('q')||'').trim();
 let album=params.get('album')||'';
 if(!album&&/^(https?:\/\/)?(www\.|music\.)?youtube\.com\/playlist\?/i.test(query)){
  try{album=new URL(query.startsWith('http')?query:'https://'+query).searchParams.get('list')||'';}catch{}
 }
 if(album&&!/^[a-zA-Z0-9_-]{10,120}$/.test(album))return Response.json({error:'Invalid album link.'},{status:400});
 if(!album&&(query.length<2||query.length>2048))return Response.json({error:'Enter a song, artist, album or YouTube URL.'},{status:400});
 const key=album?'album:'+album:'search:'+query.toLowerCase(),saved=cache.get(key);
 if(saved&&saved.expires>Date.now())return Response.json({results:saved.results,album:!!album});
 try{
  let results:SearchResult[];
  if(album){
   results=youtubeResults(await publicText('https://www.youtube.com/playlist?list='+encodeURIComponent(album)),'song',true);
   if(!results.length)throw Error('This album is empty, private or unavailable.');
  }else{
   const input=parseMusicInput(query);
   if(input){
    const info=JSON.parse(await publicText('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent(input.url!),128*1024)) as {title?:string;author_name?:string};
    if(!info.title)throw Error('This song is unavailable or private.');
    results=[{id:input.id!,title:info.title,source:'YouTube · '+(info.author_name||''),quality:'Original AAC/M4A · audio only',url:input.url!}];
   }else{
    if(query.length>120)return Response.json({error:'Keep searches under 120 characters.'},{status:400});
    const [songs,albums]=await Promise.allSettled([
     publicText('https://www.youtube.com/results?search_query='+encodeURIComponent(query)),
     publicText('https://www.youtube.com/results?search_query='+encodeURIComponent(query+' album')+'&sp=EgIQAw%3D%3D')
    ]);
    results=[...(albums.status==='fulfilled'?youtubeResults(albums.value,'album'):[]),...(songs.status==='fulfilled'?youtubeResults(songs.value).slice(0,20):[])];
    if(!results.length&&songs.status==='rejected'&&albums.status==='rejected')throw Error('YouTube search is temporarily unavailable.');
   }
  }
  if(cache.size>=60)cache.delete(cache.keys().next().value!);
  cache.set(key,{expires:Date.now()+120000,results});
  return Response.json({results,album:!!album},{headers:{'Cache-Control':'public, max-age=60'}});
 }catch(error){return Response.json({error:error instanceof Error?error.message:'Search is unavailable.'},{status:502,headers:{'Cache-Control':'no-store'}});}
}
