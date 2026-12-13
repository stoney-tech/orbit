type Song={id:string;artist:string;album:string;albumArtist?:string;trackNumber?:number;artwork?:string};
export type AlbumGroup<T extends Song>={id:string;artist:string;album:string;tracks:T[];cover:T};
const normalize=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[’']/g,"'").replace(/\s+/g,' ').trim();
export function albumTitle(title:string){
 return title.replace(/\s*[([](?:deluxe(?: edition)?|expanded(?: edition)?|bonus track(?:s| version)?|explicit(?: version)?|clean(?: version)?)[)\]]\s*/gi,' ').replace(/\s+/g,' ').trim();
}
export function groupAlbums<T extends Song>(tracks:T[]):AlbumGroup<T>[]{
 const groups=new Map<string,AlbumGroup<T>>();
 for(const track of tracks){
  const album=albumTitle(track.album);
  let artist=track.albumArtist?.trim()||track.artist;
  if(!track.albumArtist&&/[,]|\bfeat\.?|\bft\.?/i.test(track.artist)){
   const credits=track.artist.split(/,|\bfeat\.?|\bft\.?/i).map(normalize);
   const candidates=[...new Set(tracks.filter(t=>normalize(albumTitle(t.album))===normalize(album)&&credits.includes(normalize(t.albumArtist||t.artist))&&!/[,]|\bfeat\.?|\bft\.?/i.test(t.albumArtist||t.artist)).map(t=>t.albumArtist||t.artist))];
   if(candidates.length===1)artist=candidates[0];
  }
  const id=JSON.stringify([normalize(artist),normalize(album)]);
  const group=groups.get(id);
  if(group){
   group.tracks.push(track);
   const score=(song:Song)=>(song.artwork?1:0)+(song.albumArtist&&song.trackNumber?2:0);
   if(score(track)>score(group.cover))group.cover=track;
  }else groups.set(id,{id,artist,album,tracks:[track],cover:track});
 }
 return [...groups.values()].sort((a,b)=>a.artist.localeCompare(b.artist)||a.album.localeCompare(b.album));
}
