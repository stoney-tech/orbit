const path=require('node:path');
const OWNER='orbit-local';
module.exports=({library})=>{
 const track=row=>({id:row.id,title:row.title,artist:row.artist||'Unknown artist',album:row.album||'Unknown album',duration:Number(row.duration)||0,size:row.size||0,mime:row.kind==='video'?'video/mp4':({'.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4','.flac':'audio/flac','.wma':'audio/x-ms-wma','.ogg':'audio/ogg','.opus':'audio/ogg','.aac':'audio/aac'}[path.extname(library.file(row.id).path).toLowerCase()]||'audio/mpeg'),owner_id:OWNER,visibility:'private',source:'This PC',artwork:row.thumbnail?'orbit-local://media/'+row.id+'/artwork':undefined,localUrl:'orbit-local://media/'+row.id+'/stream'});
 return async function request(route,method='GET',data){
  if(typeof route!=='string'||route.length>2000||!route.startsWith('/api/'))throw Error('Invalid desktop request');const url=new URL(route,'https://orbit.local');
  if(url.pathname==='/api/account'&&method==='GET')return {status:200,data:{user:{id:OWNER,username:'Windows library',avatar:null,canDownload:false}}};
  if(url.pathname==='/api/library'&&method==='GET'){const ids=library.db.prepare("SELECT id FROM media WHERE kind='music' AND missing=0 AND source_id IS NOT NULL ORDER BY title COLLATE NOCASE,id").all();return {status:200,data:ids.map(r=>track(library.describe(r.id)))};}
  if(url.pathname==='/api/my-music'){
   if(method==='GET')return {status:200,data:{favorites:library.db.prepare('SELECT id FROM media WHERE favorite=1').all().map(r=>r.id),playlists:library.playlists()}};
   if(method==='PUT'){
    if(data?.userId!==OWNER||!Array.isArray(data.favorites)||data.favorites.length>100000||!Array.isArray(data.playlists)||data.playlists.length>1000)throw Error('Invalid personal collection');
    // Snapshot saves never delete omitted playlists; explicit confirmed deletion uses its own action.
    library.db.exec('BEGIN');try{for(const p of data.playlists){if(p.id===library.allMusic().id)continue;if(!/^[A-Za-z0-9-]{1,80}$/.test(p.id))throw Error('Invalid playlist');if(p.tracks.length)library.savePlaylist({...p,tracks:[...new Set(p.tracks)]});}const saved=new Set(data.favorites);for(const row of library.db.prepare('SELECT id,favorite FROM media').all()){const value=saved.has(row.id);if(value!==!!row.favorite)library.favorite(row.id,value);}library.db.exec('COMMIT');}catch(e){library.db.exec('ROLLBACK');throw e;}return {status:204};
   }
  }
  if(url.pathname==='/api/community'){if(method==='DELETE'){const id=url.searchParams.get('id')?.replace(OWNER+':','');if(id&&id!==library.allMusic().id)library.deletePlaylist(id);}return {status:200,data:[]};}
  if(url.pathname==='/api/listens')return {status:204};
  return {status:403,data:{error:'This operation is not available in the local Windows player.'}};
 };
};
