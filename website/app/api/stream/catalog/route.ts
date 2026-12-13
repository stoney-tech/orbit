import {env} from 'cloudflare:workers';
import {boundedJson, session} from '../../../../lib/accounts';
import {imagePath, normalizeAvailability, normalizeRankedSpotlight, normalizeTitles, normalizeUpcomingSeries, normalizeWeeklyTrending, titleBackdrop, upcomingPremiereWindow} from '../../../../lib/stream-catalog';
import {openTorBoxToken} from '../../../../lib/stream-torbox';
import {importOwnerStreamKeys} from '../../../../lib/stream-owner-keys';
import {tmdbIssue,tmdbRequest,TmdbResponseError} from '../../../../lib/stream-tmdb';

export async function GET(request: Request) {
 const headers = {'Cache-Control': 'private, no-store'};
 const user = await session(request);
 if (!user) return Response.json({}, {status:401, headers});
 await importOwnerStreamKeys(user.id);
 const stored = await env.DB!.prepare(
  "SELECT sealed_key FROM orbit_stream_providers WHERE user_id=? AND provider='tmdb'"
 ).bind(user.id).first<{sealed_key:string}>();
 if (!stored?.sealed_key) {
  return Response.json({error:'Add a TMDB key in Settings to load recent movies and series.',notConfigured:true}, {status:409, headers});
 }
 if (!env.STREAM_CREDENTIAL_SECRET) return Response.json({error:'The catalogue connection is unavailable.'},{status:503,headers});

 const key = await openTorBoxToken(stored.sealed_key, user.id + ':tmdb', env.STREAM_CREDENTIAL_SECRET).catch(() => undefined);
 if (!key) return Response.json({error:'Orbit could not unlock the saved TMDB key. Save it again in Settings and test the connection.'},{status:409,headers});
 try {
  const requestParams = new URL(request.url).searchParams;
  const id = requestParams.get('id');
  const kind = requestParams.get('type');
  const season = requestParams.get('season');
  const query = requestParams.get('q');

  const tmdb = (path:string) => tmdbRequest(key,path,request.signal);

  if (requestParams.get('feed') === 'connection') {
   const {url,options} = tmdb('configuration');
   const response = await fetch(url,options);
   if (!response.ok) throw new TmdbResponseError(response.status);
   const body = await boundedJson(response,80 * 1024) as {images?:unknown}|null;
   if (!body?.images || typeof body.images !== 'object') throw Error();
   return Response.json({connected:true},{headers});
  }

  const imdbId = requestParams.get('imdb');
  if (imdbId !== null) {
   if (!/^tt[0-9]{7,12}$/.test(imdbId)) return Response.json({error:'Invalid external title ID.'},{status:400,headers});
   const {url,options} = tmdb('find/' + imdbId);
   url.searchParams.set('external_source','imdb_id');
   const response = await fetch(url,options);
   if (!response.ok) throw new TmdbResponseError(response.status);
   const body = await boundedJson(response,512 * 1024) as {movie_results?:unknown;tv_results?:unknown};
   const titles = [
    ...normalizeTitles(body.movie_results ?? [],'movie'),
    ...normalizeTitles(body.tv_results ?? [],'tv'),
   ];
   return Response.json({items:titles.map(item => ({...item,imdbId}))},{headers});
  }

  if (query !== null) {
   const q = query.trim();
   const page = requestParams.get('page') ?? '1';
   const filter = requestParams.get('kind') ?? 'all';
   if (q.length < 2 || q.length > 100 || !/^[1-9][0-9]{0,2}$/.test(page) ||
       !['all', 'movie', 'tv'].includes(filter)) {
    return Response.json({error:'Invalid search query.'}, {status:400, headers});
   }
   const types = (['movie','tv'] as const).filter(type => filter === 'all' || type === filter);
   const results = await Promise.allSettled(types.map(async type => {
    const {url,options} = tmdb('search/' + type);
    url.searchParams.set('query',q);
    url.searchParams.set('page',page);
    url.searchParams.set('include_adult','false');
    const response = await fetch(url,options);
    if (!response.ok) throw new TmdbResponseError(response.status);
    const body = await boundedJson(response, 512 * 1024) as {results:unknown;total_pages?:number};
    return {items:normalizeTitles(body.results,type),more:Number.isSafeInteger(body.total_pages) && Number(page) < Math.min(500,body.total_pages!)};
   }));
   const available = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
   if (!available.length) throw mostUsefulFailure(results);
   return Response.json({items:available.flatMap(result => result.items),more:available.some(result => result.more),
    partial:available.length !== types.length}, {headers});
  }

  if (requestParams.get('feed') === 'genres') {
   const results = await Promise.allSettled((['movie','tv'] as const).map(async type => {
    const {url,options} = tmdb('genre/' + type + '/list');
    const response = await fetch(url,options);
    if (!response.ok) throw new TmdbResponseError(response.status);
    const body = await boundedJson(response,80 * 1024) as {genres:unknown};
    if (!Array.isArray(body.genres)) throw Error();
    return body.genres.slice(0,100).flatMap(entry => entry && Number.isSafeInteger(entry.id) &&
     typeof entry.name === 'string' && entry.name.trim() ? [{id:entry.id,name:entry.name.trim().slice(0,80),type}] : []);
   }));
   const genres = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
   if (results.every(result => result.status === 'rejected')) throw mostUsefulFailure(results);
   return Response.json({genres},{headers});
  }

  const feed = requestParams.get('feed');
  if (feed === 'trending' || feed === 'upcoming') {
   const {url,options} = tmdb(feed === 'trending' ? 'trending/all/week' : 'discover/tv');
   const window = upcomingPremiereWindow(new Date());
   if (feed === 'upcoming') {
    url.searchParams.set('first_air_date.gte',window.from);
    url.searchParams.set('first_air_date.lte',window.through);
    url.searchParams.set('include_null_first_air_dates','false');
    url.searchParams.set('include_adult','false');
   }
   const response = await fetch(url,options);
   if (!response.ok) return Response.json({items:[]},{status:response.status === 429 ? 429 : 502,headers});
   const body = await boundedJson(response,512 * 1024) as {results:unknown};
   const items = feed === 'trending' ? normalizeWeeklyTrending(body?.results) : normalizeUpcomingSeries(body?.results,window);
   return Response.json({items},{headers});
  }

  if (id !== null || kind !== null || season !== null) {
   if (!id || !/^[1-9][0-9]{0,9}$/.test(id) || (kind !== 'movie' && kind !== 'tv') ||
       (season !== null && (kind !== 'tv' || !/^[0-9]{1,3}$/.test(season)))) {
    return Response.json({error:'Invalid title or season.'}, {status:400, headers});
   }
   if (feed === 'spotlight') {
    if (season !== null) return Response.json({error:'Spotlight is available by title.'},{status:400,headers});
    const {url,options} = tmdb(kind + '/' + id);
    url.searchParams.set('append_to_response','credits,videos');
    const response = await fetch(url,options);
    if (!response.ok) return Response.json({}, {status:response.status === 429 ? 429 : 502,headers});
    const body = await boundedJson(response,512 * 1024);
    return Response.json(normalizeRankedSpotlight(body),{headers});
   }
   if (feed === 'availability') {
    if (season !== null) return Response.json({error:'Availability is listed by title.'},{status:400,headers});
    const {url,options} = tmdb(kind + '/' + id + '/watch/providers');
    const response = await fetch(url,options);
    if (!response.ok) return Response.json({error:'Regional availability could not load.'},{status:502,headers});
    const body = await boundedJson(response,1024 * 1024) as {results?:unknown};
    return Response.json({regions:normalizeAvailability(body.results)},{headers});
   }
   const {url, options} = tmdb(kind + '/' + id + (season === null ? '' : '/season/' + season));
   if (season === null) {
    url.searchParams.set('append_to_response','credits,images');
    url.searchParams.set('include_image_language','en,null');
   }
   const response = await fetch(url, options);
   if (!response.ok) throw new TmdbResponseError(response.status);
   const body = await boundedJson(response, 1024 * 1024) as {
    overview?:string; backdrop_path?:string; runtime?:number; first_air_date?:string;
    seasons?:{season_number:number;name:string;episode_count:number}[];
    episodes?:{episode_number:number;name:string;overview:string;still_path:string;runtime:number;air_date:string;vote_average:number}[];
    images?:{logos?:{file_path:string;iso_639_1?:string}[];backdrops?:unknown};
    credits?:{cast?:{id:number;name:string;character:string;profile_path:string}[]};
   };
   const label = (value:unknown,limit=240) => typeof value === 'string' ? value.trim().slice(0,limit) : '';
   const unique = new Set<number>();
   if (season !== null) {
    if (!Array.isArray(body.episodes)) throw Error();
    return Response.json({episodes:body.episodes.slice(0,1000).flatMap(item => {
     if (!item || !Number.isSafeInteger(item.episode_number) || item.episode_number < 1 || unique.has(item.episode_number)) return [];
     unique.add(item.episode_number);
     return [{
      number:item.episode_number, name:label(item.name), description:label(item.overview,5000),
      still:imagePath(item.still_path), runtime:Number.isSafeInteger(item.runtime) && item.runtime > 0 ? item.runtime : null,
      date:typeof item.air_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.air_date) ? item.air_date : null,
      rating:typeof item.vote_average === 'number' && item.vote_average > 0 && item.vote_average <= 10 ? item.vote_average : undefined,
     }];
    })}, {headers});
   }
   const logos = Array.isArray(body.images?.logos) ? body.images.logos.filter(item => item && imagePath(item.file_path)?.endsWith('.png')) : [];
   const logo = logos.find(item => item.iso_639_1 === 'en') ?? logos[0];
   const cast = Array.isArray(body.credits?.cast) ? body.credits.cast.slice(0,24).flatMap(person => {
    if (!person || !Number.isSafeInteger(person.id) || unique.has(person.id) || !label(person.name)) return [];
    unique.add(person.id);
    return [{id:person.id,name:label(person.name),character:label(person.character),photo:imagePath(person.profile_path)}];
   }) : [];
   return Response.json({description:label(body.overview,5000), backdrop:titleBackdrop(body.images?.backdrops,body.backdrop_path), logo:imagePath(logo?.file_path),
    year:typeof body.first_air_date === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(body.first_air_date) ?
     Number(body.first_air_date.slice(0,4)) : undefined,
    runtime:Number.isSafeInteger(body.runtime) && body.runtime! > 0 ? body.runtime : undefined, cast,
    seasons:Array.isArray(body.seasons) ? body.seasons.filter(item => item && Number.isSafeInteger(item.season_number) &&
     item.season_number >= 0 && Number.isSafeInteger(item.episode_count) && item.episode_count > 0)
     .map(item => ({number:item.season_number,name:label(item.name),count:item.episode_count})) : [],
   }, {headers});
  }

  const rows = await Promise.allSettled((['movie','tv'] as const).map(async type => {
   const {url:endpoint, options} = tmdb('discover/' + type);
   const now = new Date();
   const from = new Date(now.getTime() - 30 * 86400000);
   const field = type === 'movie' ? 'primary_release_date' : 'first_air_date';
   endpoint.searchParams.set(field + '.gte', from.toISOString().slice(0,10));
   endpoint.searchParams.set(field + '.lte', now.toISOString().slice(0,10));
   endpoint.searchParams.set('sort_by', 'popularity.desc');
   endpoint.searchParams.set('include_adult', 'false');
   const response = await fetch(endpoint, options);
   if (!response.ok) throw new TmdbResponseError(response.status);
   const body = await boundedJson(response, 512 * 1024) as {results:unknown};
   return normalizeTitles(body.results,type).slice(0,20);
  }));
  if (rows.every(row => row.status === 'rejected')) throw mostUsefulFailure(rows);
  return Response.json({
   movies:rows[0].status === 'fulfilled' ? rows[0].value : [],
   shows:rows[1].status === 'fulfilled' ? rows[1].value : [],
   partial:rows.some(row => row.status === 'rejected'),
  }, {headers});
 } catch (error) {
  const issue = tmdbIssue(error);
  return Response.json({error:issue.error},{status:issue.status,headers});
 }
}

function mostUsefulFailure(results:PromiseSettledResult<unknown>[]) {
 const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
 return failures.find(error => tmdbIssue(error).status === 422) ?? failures.find(error => tmdbIssue(error).status === 429) ?? failures[0];
}
