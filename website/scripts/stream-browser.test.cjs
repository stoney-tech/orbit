/**
 * Run against a built Orbit preview:
 * ORBIT_STREAM_PREVIEW=http://127.0.0.1:4192 xvfb-run -a electron --no-proxy-server \
 *   --ozone-platform=x11 --disable-gpu scripts/stream-browser.test.cjs
 * Requires Chromium via Electron and ffmpeg. Optional: ORBIT_STREAM_SCREENSHOTS, ORBIT_TEST_DISCOVERY=1, ORBIT_TEST_TORBOX=1, ORBIT_TEST_WATCH_HISTORY=1, ORBIT_TEST_DOWNLOAD=1, ORBIT_TEST_LOCAL_COPY=1, ORBIT_TEST_DOWNLOAD_RELOAD=1.
 * Use ORBIT_TEST_TORBOX=1 ORBIT_TEST_LONG_PC_HLS=1 to measure the three-minute paired-PC HLS buffer.
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const name = (id, title, type) => ({
 id, title, type, poster: null, backdrop: null, year: 2024, rating: 7, genres: [18],
});
const movie = {...name(201, 'Fresh Movie', 'movie'), poster:'/fixture-poster.svg', backdrop:'/fixture-backdrop.svg', description:'A fictional test catalogue entry.'};
const uiRefresh = process.env.ORBIT_TEST_UI === '1';
const torBoxArtworkEnabled = process.env.ORBIT_TEST_TORBOX_ARTWORK === '1';
const series = {...name(101, 'Fresh Series', 'tv'),year:2023,
 ...(uiRefresh ? {poster:'/fixture-series-poster.svg',backdrop:'/fixture-series-backdrop.svg'} : {})};
const stale = name(202, 'Obsolete Result', 'movie');
const discoveryEnabled = process.env.ORBIT_TEST_DISCOVERY === '1';
const premiereDate = new Date(Date.now() + 86400 * 1000 * 2).toISOString().slice(0,10);
const premiere = {...name(601,'Fixture Upcoming Series','tv'),premiereDate,poster:movie.poster,backdrop:movie.backdrop};
const torBoxOrigin = 'https://nexus-087.enam.tb-cdn.io';
const torBoxVideo = {torrentId:47,fileId:3,title:'Fixture TorBox Feature.webm'};
const torBoxTranscodedVideo = {torrentId:53,fileId:7,title:'Script Fixture Movie.mkv',kind:'usenet'};
const torBoxWebVideo = {torrentId:61,fileId:2,title:'Home Recording.webm',kind:'webdl'};
const pcWebVideo = {torrentId:62,fileId:6,title:'Home Recording From PC.webm',kind:'webdl'};
const pcSkipSegments = [
 {kind:'intro',start:0,end:2.2},
 {kind:'recap',start:3,end:4.5},
 {kind:'credits',start:18,end:22},
];
const startupSegmentCount = 4;
const segmentSeconds = 2;
const longComputerBuffer = process.env.ORBIT_TEST_LONG_PC_HLS === '1';
const pcSkipDuration = longComputerBuffer ? 210 : 24;
const pcSkipSegmentCount = pcSkipDuration / segmentSeconds;
const torBoxRecoveryVideo = {torrentId:54,fileId:8,title:'Direct TorBox Recovery.mp4'};
const orionMovie = name(405,'Orion Fixture Feature','movie');
const orionVideo = {torrentId:81,fileId:4,title:'Orion.Fixture.Feature.2024.webm'};
const orionOffer = {id:'of1.'+'O'.repeat(96),label:orionVideo.title,quality:'1080p'};
const computerMovie = name(407,'Computer Fixture Feature','movie');
const pcOriginMovie = name(408,'Linux Origin Feature','movie');
const pcOriginSeries = name(409,'Linux Origin Series','tv');
const pcOriginVideo = {torrentId:84,fileId:5};
const pcOfferMovie = name(410,'PC Offer Feature','movie');
const pcOffer = {id:'of1.'+'P'.repeat(96),label:'PC.Offer.Feature.2024.1080p.mkv'};
const pcOfferVideo = {torrentId:85,fileId:6,title:pcOffer.label};
const ownedMovie = name(411,'Owned Fixture Feature','movie');
const ownedVideo = {id:'u-795d942b-84f4-4b02-b3dd-b3b2eed00007',title:'Owned.Fixture.Feature.2024.webm'};
const autoOrionMovie = name(412,'Automatic Orion Feature','movie');
const autoOrionVideo = {torrentId:86,fileId:7,title:'Automatic.Orion.Feature.2024.1080p.webm'};
const autoOrionOffer = {id:'of1.'+'R'.repeat(96),label:autoOrionVideo.title,autoSaveEligible:true};
const autoPcMovie = name(413,'Automatic Computer Feature','movie');
const autoPcVideo = {torrentId:87,fileId:8,title:'Automatic.Computer.Feature.2024.1080p.webm'};
const autoPcOffer = {id:'of1.'+'C'.repeat(96),label:autoPcVideo.title,autoSaveEligible:true};
const alternativeOffer = {id:'of1.'+'A'.repeat(96),label:'Alternative release'};
const computerVideo = {torrentId:82,fileId:14,title:'Computer.Fixture.Feature.2024.mkv'};
const computerJob = '795d942b-84f4-4b02-b3dd-b3b2eed00003';
const computerMedia = '/api/connect/video/' + computerJob;
const autoMovie = name(401,'Script Fixture Movie','movie');
const autoSeries = name(402,'Script Fixture Series','tv');

const browserProfile = process.env.ORBIT_TEST_DOWNLOAD_RELOAD === '1' ?
 fs.mkdtempSync(path.join(os.tmpdir(),'orbit-download-browser-profile-')) : undefined;
if (browserProfile) {
 app.setPath('userData',browserProfile);
 app.setPath('sessionData',browserProfile);
 process.once('exit',() => fs.rmSync(browserProfile,{recursive:true,force:true}));
}

function videoResponse(video, requestedRange) {
 const range = /^bytes=(\d+)-(\d+)?$/.exec(requestedRange || '');
 const start = range ? Number(range[1]) : 0;
 const end = range && range[2] ? Math.min(Number(range[2]),video.length-1) : video.length-1;
 if (start > end) return {status:416,headers:{'Content-Range':'bytes */' + video.length}};
 const headers = {'Content-Type':'video/webm','Content-Length':String(end-start+1),'Accept-Ranges':'bytes'};
 if (range) headers['Content-Range'] = `bytes ${start}-${end}/${video.length}`;
 return {status:range ? 206 : 200,headers,data:video.subarray(start,end+1)};
}

function fixtures(preview, video, port, directory) {
 let signedIn = false;
 let configuredProviders = [];
 let autoSaveSources = false;
 let autoSaveReady = false;
 let providerSettingsRequests = 0;
 let sessionCount = 0;
 let accountRequests = 0;
 let catalogueAvailable = true;
 let featuredMovie;
 const queries = [];
 const imdbLookups = [];
 const starts = [];
 const writes = [];
 const rejected = [];
 const torBoxLists = [];
 const torBoxFileQueries = [];
 const torBoxLinks = [];
 const torBoxLookups = [];
 const orionLookups = [];
 const orionTitleLookupGates = new Map();
 const orionSaves = [];
 const orionChecks = [];
 const offerSources = new Map([[orionOffer.id,{title:orionMovie.title,video:orionVideo}],
  [pcOffer.id,{title:pcOfferMovie.title,video:pcOfferVideo}],
  [autoOrionOffer.id,{title:autoOrionMovie.title,video:autoOrionVideo}],
  [autoPcOffer.id,{title:autoPcMovie.title,video:autoPcVideo}]]);
 const offerJobs = new Map();
 const personalLookups = [];
 const computerActions = [];
 const computerSegments = [];
 const computerSearchActions = [];
 const computerSearches = new Map();
 let computerOnline = false;
 let computerDirect = false;
 let computerPlaybackReference;
 let computerConfiguredOffers = null;
 let preparedSkipSegments = startupSegmentCount;
 let preparedComputerSegments = startupSegmentCount;
 let computerWaitState = null;
 let computerPolls = 0;
 let computerStatusReads = 0;
 let computerTransientStatus = false;
 const savedSources = [];
 const items = [1, 2].map(episode => ({
  id: 'episode-' + episode,
  title: 'Fresh Series S1 E' + episode,
  catalogKey: 'tmdb:tv:101:1:' + episode,
  url: 'http://127.0.0.1:' + port + '/fixture.webm',
  position: episode + 2,
  duration: 24,
  updatedAt: episode,
 }));
 items.push({
  id:'episode-3',title:'Fresh Series S2 E1',catalogKey:'tmdb:tv:101:2:1',
  url:'http://127.0.0.1:' + port + '/fixture.webm',position:0,duration:24,updatedAt:0,
 });
 const sessions = new Map();
 const watchlist = new Map();
 const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  function json(value, status = 200) {
   res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
   res.end(JSON.stringify(value));
  }
  try {
   if (['/api/stream','/api/stream/personal-video','/api/stream/torbox','/api/stream/orion','/api/connect/video','/api/connect/torbox-search'].includes(url.pathname) && req.method !== 'GET' &&
       req.headers.origin !== 'http://127.0.0.1:' + port) return json({error:'Invalid request origin.'},403);
   if (url.pathname === '/api/account') {
    accountRequests++;
    return json({user: signedIn ? {id:'test-user', username:'Fixture Profile'} : null});
   }
   if (url.pathname === '/api/stream/providers') {
    providerSettingsRequests++;
    return signedIn ? json({configured:configuredProviders,autoSaveSources}) : json({},401);
   }
   if (url.pathname === '/api/stream/personal-video' && req.method === 'POST') {
    if (!signedIn) return json({error:'Sign in first.'},401);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const {lookup} = JSON.parse(Buffer.concat(chunks).toString());
    personalLookups.push(lookup);
    return json({video:lookup?.title === ownedMovie.title && lookup.year === ownedMovie.year ? ownedVideo : null});
   }
   if (url.pathname === '/fixture.webm' || url.pathname === '/api/media/'+ownedVideo.id) {
    if (url.pathname !== '/fixture.webm' && !signedIn) return json({error:'Sign in first.'},401);
    const {status,headers,data} = videoResponse(video,req.headers.range);
    res.writeHead(status,headers);
    return res.end(data);
   }
   if (url.pathname === '/api/stream/catalog') {
    const imdbId = url.searchParams.get('imdb');
    if (imdbId) {
     imdbLookups.push(imdbId);
     if (imdbId === 'tt1111111') return json({error:'TMDB rejected the saved credential.'},422);
     if (imdbId === 'tt2222222') return json({items:[]});
     if (imdbId === 'tt3333333') {
      await wait(700);
      return json({items:[series]});
     }
     return json({items:[movie]});
    }
    const feed = url.searchParams.get('feed');
    if (feed === 'availability') return json({regions:[{region:'US',offers:[{type:'Subscription',providers:['Fixture Service']}]}]});
    if (feed === 'trending') return json({items:featuredMovie ? [featuredMovie] : discoveryEnabled ?
     [movie,series,...Array.from({length:9},(_,index) => name(300+index,'Ranked fixture '+index,'movie'))] : [movie,series]});
    if (feed === 'upcoming') return json({items:discoveryEnabled ? [premiere] : []});
    if (feed === 'spotlight') return json({cast:['Fixture Lead'],trailer:'https://www.youtube.com/watch?v=Nv123456789'});
    if (feed === 'genres') return json({genres:[{id:18,name:'Drama',type:'movie'},{id:18,name:'Drama',type:'tv'}]});
    const query = url.searchParams.get('q');
    const kind = url.searchParams.get('kind');
    if (query) {
     queries.push({query,kind});
     if (torBoxArtworkEnabled && query === 'Fresh Movie') return json({items:[{...movie,poster:'/fixture-episode-still.jpg'}]});
     if (torBoxArtworkEnabled && query === 'Fresh Series') return json({items:[{...series,poster:'/fixture-episode-still.jpg'}]});
     if (query === 'obsolete') {
      await wait(1200);
      return json({items:[stale]});
     }
     if (query === 'linux origin') return json({items:[pcOriginMovie]});
     if (query === 'linux origin series') return json({items:[pcOriginSeries]});
     if (query === 'pc offer') return json({items:[pcOfferMovie]});
     if (query === 'owned fixture') return json({items:[ownedMovie]});
     if (query === 'automatic orion') return json({items:[autoOrionMovie]});
     if (query === 'automatic computer') return json({items:[autoPcMovie]});
     if (query === 'computer fixture') return json({items:[computerMovie]});
     if (query === 'orion fixture') return json({items:[orionMovie]});
     if (query === 'script fixture') return json({items:[autoMovie,autoSeries]});
     return json({items:[movie,series].filter(item => !kind || kind === 'all' || item.type === kind)});
    }
    if (url.searchParams.get('season') === '2') return json({episodes:[
     {number:1,name:'New season',description:'Season two opener',runtime:24,date:'2024-01-02'},
    ]});
    if (url.searchParams.has('season')) return json({episodes:[
     {number:1,name:'Opening chapter',description:'First episode description',runtime:24,date:'2024-01-02',still:'/fixture-episode-still.jpg'},
     {number:2,name:'Second chapter',description:'Second episode description',runtime:24,date:'2024-01-03',still:'/fixture-episode-still.jpg'},
    ]});
    if (url.searchParams.has('id')) return json({description:'A fixture title description.',year:2024,seasons:url.searchParams.get('type') === 'movie' ? [] : [
     {number:1,name:'Season 1',count:2},{number:2,name:'Season 2',count:1},
    ]});
    return catalogueAvailable ? json({movies:[featuredMovie ?? movie],shows:[series]}) : json({error:'TMDB service unavailable.'},502);
   }
   if (url.pathname === '/api/connect/torbox-search') {
    if (!signedIn) return json({error:'Sign in first.'},401);
    if (req.method === 'GET') {
     const id = url.searchParams.get('id');
     const query = computerSearches.get(id);
     if (!query) return json({error:'No such search.'},404);
     if (query === 'obsolete recording') return json({id,status:'queued'});
     return json({id,status:'complete',videos:query === 'home recording' ? [pcWebVideo] : [],nextCursor:null,partial:false});
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    computerSearchActions.push(body);
    if (body.action === 'cancel') {
     computerSearches.delete(body.id);
     return json({id:body.id,status:'cancelled'});
    }
    if (!computerDirect) return json({code:'computer-offline',error:'The computer is offline.'},409);
    if (body.action !== 'start' || !body.query) return json({error:'Invalid search.'},400);
    const id = '795d942b-84f4-4b02-b3dd-' + String(computerSearchActions.length).padStart(12,'0');
    computerSearches.set(id,body.query);
    return json({id,status:'queued'},201);
   }
   if (url.pathname === '/api/connect/video') {
    if (!signedIn) return json({error:'Sign in first.'},401);
    if (req.method === 'GET') {
     if (!url.searchParams.has('id')) return json({available:computerOnline,localTorBox:computerDirect});
     if (url.searchParams.get('id') !== computerJob) return json({error:'No such job.'},404);
     computerStatusReads++;
     if (computerTransientStatus) {
      computerTransientStatus = false;
      return json({error:'Temporary connection problem while waiting for the PC.'},503);
     }
     if (computerWaitState) return json({id:computerJob,status:computerWaitState === 'searching' ? 'processing' : computerWaitState,reference:computerPlaybackReference,
      ...(computerWaitState === 'queued' && !computerOnline ? {waitingForComputer:true} : {}),
      ...(computerWaitState === 'processing' ? {duration:24} : {})});
     if (computerConfiguredOffers) return json({id:computerJob,status:'failed',code:'library-no-match',offers:computerConfiguredOffers});
     if (!computerPolls++) return json({id:computerJob,status:'processing',duration:24});
     const skipFixture = computerPlaybackReference?.torrentId === pcWebVideo.torrentId;
     return json({id:computerJob,status:'ready',duration:skipFixture ? pcSkipDuration : 24,playlist:computerMedia+'/index.m3u8',reference:computerPlaybackReference,
      preparedDuration:(skipFixture ? preparedSkipSegments : preparedComputerSegments)*segmentSeconds,
      ...(skipFixture ? {skipSegments:pcSkipSegments} : {})});
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    computerActions.push(body);
    if (body.action === 'cancel') return json({id:computerJob,status:'cancelled'});
    computerConfiguredOffers = null;
    if (body.action === 'start-local') {
     if (body.lookup?.title === orionMovie.title) await orionTitleLookupGates.get('computer');
     if (!computerDirect) return json({code:'computer-offline',error:'The computer is offline.'},409);
     if (body.lookup?.title === pcOfferMovie.title && body.catalogKey === 'tmdb:movie:'+pcOfferMovie.id) {
      computerConfiguredOffers = [pcOffer];
      computerPlaybackReference = undefined;
      return json({id:computerJob,status:'queued'},201);
     }
     if (body.lookup?.title === autoPcMovie.title && body.catalogKey === 'tmdb:movie:'+autoPcMovie.id) {
      computerConfiguredOffers = [alternativeOffer,autoPcOffer];
      computerPlaybackReference = undefined;
      return json({id:computerJob,status:'queued'},201);
     }
     const fromSearch = body.reference?.torrentId === pcWebVideo.torrentId &&
      body.reference?.fileId === pcWebVideo.fileId && body.reference?.kind === pcWebVideo.kind;
     const fromTitle = [pcOriginMovie.title,pcOriginSeries.title,orionMovie.title].includes(body.lookup?.title);
     if (!fromSearch && !fromTitle && body.reference?.torrentId !== pcOriginVideo.torrentId) {
      return json({code:'library-no-match',error:'No video found.'},404);
     }
     computerPlaybackReference = fromSearch ? body.reference : pcOriginVideo;
     computerPolls = 0;
     return json({id:computerJob,status:'queued'},201);
    }
    computerPlaybackReference = undefined;
    if (body.action !== 'start' || body.reference?.fileId !== computerVideo.fileId ||
        body.reference?.torrentId !== computerVideo.torrentId) return json({error:'Invalid job.'},400);
    if (!computerOnline) return json({error:'Open Orbit on a paired computer and enable video conversion.'},409);
    computerPolls = 0;
    return json({id:computerJob,status:'queued'},201);
   }
   if (url.pathname.startsWith(computerMedia+'/')) {
    if (!signedIn) return json({error:'Sign in first.'},401);
    const name = url.pathname.slice(computerMedia.length+1);
    const skipFixture = computerPlaybackReference?.torrentId === pcWebVideo.torrentId;
    const prefix = skipFixture ? 'pc-skip' : 'authorized';
    const preparedSegments = skipFixture ? preparedSkipSegments : preparedComputerSegments;
    const match = /^(0|[1-9]\d{0,2})\.ts$/.exec(name);
    if (name !== 'index.m3u8' && (!match || Number(match[1]) >= preparedSegments)) {
     return json({error:'No such segment.'},404);
    }
    computerSegments.push(name);
    if (name === 'index.m3u8') {
     let manifest = fs.readFileSync(path.join(directory,prefix+'.m3u8'),'utf8').replace(/(?:authorized|pc-skip)(\d+)\.ts/g,'$1.ts');
     if (preparedSegments < (skipFixture ? pcSkipSegmentCount : startupSegmentCount)) {
      const lines = manifest.split('\n');
      const first = lines.findIndex(line => line.startsWith('#EXTINF:'));
      const header = lines.slice(0,first).filter(line => !line.startsWith('#EXT-X-PLAYLIST-TYPE:VOD'));
      manifest = [...header,'#EXT-X-START:TIME-OFFSET=0.000,PRECISE=YES',
       ...lines.slice(first,first+preparedSegments*2),''].join('\n');
     }
     res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl','Cache-Control':'private, no-store'});
     return res.end(manifest);
    }
    res.writeHead(200,{'Content-Type':'video/mp2t','Cache-Control':'private, no-store'});
    return res.end(fs.readFileSync(path.join(directory,prefix+name)));
   }
   if (url.pathname === '/api/stream/orion') {
    if (!signedIn) return json({error:'Sign in first.'},401);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    orionLookups.push(body);
    if (body.catalogKey === 'tmdb:movie:'+orionMovie.id) await orionTitleLookupGates.get('orionoid');
    if (body.catalogKey === 'tmdb:movie:'+autoOrionMovie.id) return json({offers:[autoOrionOffer,alternativeOffer]});
    return json({offers:body.catalogKey === 'tmdb:movie:'+orionMovie.id ? [orionOffer] : []});
   }
   if (url.pathname === '/api/stream/torbox') {
    if (!signedIn) return json({error:'Sign in to Orbit first.'},401);
    if (req.method === 'GET') {
     const offset = Number(url.searchParams.get('offset') ?? 0);
     const query = url.searchParams.get('q');
     torBoxLists.push(offset);
     if (query) torBoxFileQueries.push(query);
     if (url.searchParams.get('kind') === 'all' && query === 'home recording') {
      return json({videos:[torBoxWebVideo],nextCursor:null});
     }
     if (url.searchParams.get('kind') === 'webdl') {
      return json({videos:query === 'home recording' ? [torBoxWebVideo] : [],nextOffset:null});
     }
     const artworkFiles = [
      {torrentId:92,fileId:1,title:'Fresh.Movie.2024.1080p.WEB-DL.mkv'},
      {torrentId:92,fileId:2,title:'Fresh.Movie.1998.1080p.WEB-DL.mkv'},
      {torrentId:92,fileId:3,title:'Fresh.Series.S02E05.1080p.mp4'},
     ];
     return json(offset === 0 ? {videos:torBoxArtworkEnabled ? [...artworkFiles,torBoxVideo,torBoxRecoveryVideo] : [torBoxVideo,torBoxRecoveryVideo],nextOffset:30} : {
      videos:[{torrentId:52,fileId:4,title:'Fixture TorBox Second Page.webm'}],nextOffset:null,
     });
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body.action === 'find') {
     torBoxLookups.push(body.lookup);
     if (body.lookup?.title === orionMovie.title) await orionTitleLookupGates.get('torbox');
     if (body.lookup?.title === computerMovie.title) {
      return json({computerPlayback:true,video:computerVideo,error:'This TorBox video needs conversion on your computer.'},403);
     }
     if (![autoMovie.title,autoSeries.title].includes(body.lookup?.title) || body.lookup?.season === 2) {
      return json({video:null});
     }
     await wait(350);
     const transcode = body.lookup.title === autoMovie.title;
     const matched = transcode ? torBoxTranscodedVideo : torBoxVideo;
     const signedUrl = torBoxOrigin + (transcode ? '/stream' : '/authorized.webm') + '?signature=fixture-' + (torBoxLinks.length + 1);
     torBoxLinks.push({url:signedUrl,torrentId:matched.torrentId,fileId:matched.fileId});
     return json({video:matched,url:signedUrl,...(transcode ? {format:'hls'} : {})});
    }
    if (body.action === 'save-orion') {
     const source = offerSources.get(body.offer);
     if (!source || (body.automatic === true ? !autoSaveSources : body.authorized !== true)) {
      return json({error:'Invalid or unauthorized offer.'},400);
     }
     orionSaves.push(body);
     offerJobs.set(source.video.torrentId,{...source,automatic:body.automatic === true,checks:0});
     if (body.offer === autoPcOffer.id) return json({saveStatus:'queued'});
     return json({saveStatus:'submitted',job:{id:source.video.torrentId,kind:'torrent'}});
    }
    if (body.action === 'check-orion-save') {
     const id = body.job?.id ?? offerSources.get(body.offer)?.video.torrentId;
     const job = offerJobs.get(id);
     if (!job || body.lookup?.title !== job.title) return json({error:'Invalid job.'},400);
     orionChecks.push({id,body});
     if (!job.checks++ || (job.automatic && !autoSaveReady)) return json({saveStatus:'pending'});
     const url = torBoxOrigin+'/authorized.webm?signature=orion-fixture-'+job.video.torrentId;
     torBoxLinks.push({url,torrentId:job.video.torrentId,fileId:job.video.fileId});
     return json({saveStatus:'ready',video:job.video,url});
    }
    const known = [torBoxVideo,torBoxRecoveryVideo,torBoxWebVideo,{torrentId:52,fileId:4}].some(video =>
     body.torrentId === video.torrentId && body.fileId === video.fileId && body.kind === video.kind);
    if (!known || body.torrentId === 52) return json({error:'Fixture source unavailable.'},404);
    const recovery = body.torrentId === torBoxRecoveryVideo.torrentId;
    if (recovery) await wait(450);
    const pathname = recovery ? body.transcode ? '/stream' : '/unsupported.mp4' : '/authorized.webm';
    const signedUrl = torBoxOrigin + pathname + '?signature=fixture-' + (torBoxLinks.length + 1);
    torBoxLinks.push({url:signedUrl,torrentId:body.torrentId,fileId:body.fileId});
    return json({url:signedUrl,...(recovery && body.transcode ? {format:'hls'} : {})});
   }
   if (url.pathname === '/api/stream/watchlist') {
    if (!signedIn) return json({error:'Sign in first.'},401);
    if (req.method === 'GET') return json({items:[...watchlist.values()]});
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (req.method === 'DELETE') watchlist.delete(body.key);
    if (req.method === 'PUT') watchlist.set(body.key,body);
    return json({ok:true});
   }
   if (url.pathname === '/api/stream') {
    if (!signedIn) return json({error:'Sign in first.'},401);
    if (req.method === 'GET') return json({items});
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (req.method === 'POST' && body.action !== 'start') {
     if (body.torbox?.torrentId === torBoxRecoveryVideo.torrentId) return json({error:'Your Stream library is full.'},409);
     if (body.torbox && body.url !== undefined) return json({error:'Save the source reference rather than its signed URL.'},400);
     if (body.personalId && body.personalId !== ownedVideo.id) return json({error:'Unknown personal video.'},404);
     const url = body.torbox ? 'torbox:' + (body.torbox.kind ? body.torbox.kind + ':' : '') +
      body.torbox.torrentId + ':' + body.torbox.fileId : body.personalId ? 'personal:'+body.personalId : body.url;
     const prior = items.find(item => body.catalogKey ? item.catalogKey === body.catalogKey : item.url === url && !item.catalogKey);
     if (prior) return json({item:prior});
     const item = {id:'fixture-saved-' + (savedSources.length+1),title:body.title,url,
      catalogKey:body.catalogKey ?? null,position:0,duration:0,updatedAt:Date.now(),dismissed:0};
     items.push(item);
     savedSources.push(body);
     return json({item},201);
    }
    const item = items.find(candidate => candidate.id === body.id);
    if (!item) return json({error:'Unknown stream'},404);
    if (req.method === 'POST' && body.action === 'start') {
     const token = 'fixture-token-' + ++sessionCount;
     sessions.set(body.id,{token,sequence:0});
     starts.push({id:body.id,token});
     return json({playbackSession:token});
    }
    if (req.method === 'PATCH' && body.action === 'dismiss') {
     for (const sibling of items) {
      sibling.dismissed = 1;
      sessions.delete(sibling.id);
     }
     return json({ok:true});
    }
    if (req.method === 'PATCH') {
     const session = sessions.get(body.id);
     if (!session || session.token !== body.playbackSession || !Number.isInteger(body.sequence) || body.sequence <= session.sequence) {
      rejected.push(body);
      return json({error:'Stale progress'},409);
     }
     session.sequence = body.sequence;
     Object.assign(item,{position:body.position,duration:body.duration,dismissed:0,updatedAt:Date.now()});
     writes.push(body);
     return json({ok:true});
    }
   }
   const target = new URL(url.pathname + url.search, preview);
   const upstream = http.request(target,{method:req.method,headers:{...req.headers,host:target.host}},response => {
    res.writeHead(response.statusCode,response.headers);
    response.pipe(res);
   });
   upstream.on('error', () => json({error:'Orbit preview is unavailable'},502));
   req.pipe(upstream);
  } catch (error) {
   if (!res.headersSent) json({error:String(error)},500);
   else res.end();
  }
 });
 return {server,queries,imdbLookups,starts,writes,rejected,items,torBoxLists,torBoxFileQueries,torBoxLinks,torBoxLookups,orionLookups,orionSaves,orionChecks,personalLookups,computerActions,computerSegments,computerSearchActions,savedSources,accountRequests:() => accountRequests,
  providerSettingsRequests:() => providerSettingsRequests,
  computerStatusReads:() => computerStatusReads,
  holdOrionTitleLookup(stage) {
   let resume;
   orionTitleLookupGates.set(stage,new Promise(resolve => {resume=resolve;}));
   return () => {orionTitleLookupGates.delete(stage);resume();};
  },
  setComputerOnline(value){computerOnline=value;},
  setComputerDirect(value){computerDirect=value;},
  setComputerWaitState(value){computerWaitState=value;},
  failNextComputerStatus(){computerTransientStatus=true;},
  setFeaturedMovie(value){featuredMovie=value;},
  prepareSkipFixture(){preparedSkipSegments=pcSkipSegmentCount;},
  prepareComputerSegments(count){preparedComputerSegments=count;},
  setAutoSaveSources(value){autoSaveSources=value;},
  setAutoSaveReady(value){autoSaveReady=value;},
  setCatalogueAvailable(available){catalogueAvailable = available;},setConfiguredProviders(providers){configuredProviders=providers;},signIn(){signedIn = true;}};
}

async function run() {
 const preview = new URL(process.env.ORBIT_STREAM_PREVIEW || 'http://127.0.0.1:4192');
 assert.equal(preview.protocol,'http:');
 assert.equal(preview.hostname,'127.0.0.1','The test uses an isolated loopback preview.');
 const port = Number(process.env.ORBIT_STREAM_FIXTURE_PORT || 4193);
 assert.notEqual(port,Number(preview.port));
 const directory = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-stream-browser-'));
 const file = path.join(directory,'fixture.webm');
 let fixture;
 try {
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=navy:s=320x180:r=15:d=24','-an','-c:v','libvpx-vp9',file]);
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i',`color=c=teal:s=320x180:r=15:d=${startupSegmentCount*segmentSeconds}`,
   '-an','-c:v','libx264','-pix_fmt','yuv420p','-g','30','-f','hls','-hls_time','2','-hls_playlist_type','vod',path.join(directory,'authorized.m3u8')]);
  if (process.env.ORBIT_TEST_TORBOX === '1') execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i',`color=c=teal:s=320x180:r=15:d=${pcSkipDuration}`,
   '-an','-c:v','libx264','-pix_fmt','yuv420p','-g','30','-f','hls','-hls_time','2','-hls_playlist_type','event',path.join(directory,'pc-skip.m3u8')]);
  const video = fs.readFileSync(file);
  let restartVideo;
  if (process.env.ORBIT_TEST_DOWNLOAD_RELOAD === '1') {
   const restartFile = path.join(directory,'restart.webm');
   execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=s=640x360:r=15:d=18',
    '-an','-c:v','libvpx-vp9','-deadline','realtime','-b:v','1200k',restartFile]);
   restartVideo = fs.readFileSync(restartFile);
   assert.ok(restartVideo.length > 512*1024,'download fixture contains a resumable checkpoint');
  }
  const resumeRanges = [];
  fixture = fixtures(preview,video,port,directory);
  await new Promise((resolve,reject) => fixture.server.once('error',reject).listen(port,'127.0.0.1',resolve));
  const window = new BrowserWindow({width:1280,height:900,useContentSize:true,webPreferences:{backgroundThrottling:false,partition:browserProfile ? 'persist:orbit-download-recovery' : 'orbit-stream-test'}});
  const providerRequests = [];
  await window.webContents.session.protocol.handle('https', request => {
   const url = new URL(request.url);
   if (url.origin === torBoxOrigin) {
    if (url.pathname === '/unsupported.mp4') return new Response(null,{status:404});
    if (url.pathname === '/stream' || /^\/authorized[0-9]+\.ts$/.test(url.pathname)) {
     const manifest = url.pathname === '/stream';
     if (manifest && !fixture.torBoxLinks.some(link => link.url === request.url)) return new Response(null,{status:404});
     const filename = manifest ? 'authorized.m3u8' : url.pathname.slice(1);
     providerRequests.push({type:'torbox-hls',filename});
     return new Response(fs.readFileSync(path.join(directory,filename)),{headers:{
      'Content-Type':manifest ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
      'Access-Control-Allow-Origin':'http://127.0.0.1:' + port,
     }});
    }
    if (!fixture.torBoxLinks.some(link => link.url === request.url)) return new Response(null,{status:404});
    if (restartVideo && fixture.torBoxLinks.findIndex(link => link.url === request.url) >= 2) {
     const range = request.headers.get('range');
     resumeRanges.push(range);
     const response = videoResponse(restartVideo,range);
     const headers = {...response.headers,'Access-Control-Allow-Origin':'http://127.0.0.1:' + port,
      'Access-Control-Expose-Headers':'Content-Range, ETag','ETag':'"restart-fixture-v1"'};
     if (!range) {
      // Deliver one committed checkpoint, then let the browser pause before the rest.
      let timer;
      const body = new ReadableStream({
       start(controller) {
        controller.enqueue(response.data.subarray(0,512*1024));
        timer=setTimeout(() => {controller.enqueue(response.data.subarray(512*1024));controller.close();},9000);
       },
       cancel() {clearTimeout(timer);},
      });
      return new Response(body,{headers,status:200});
     }
     return new Response(response.data,{headers,status:response.status});
    }
    const response = videoResponse(video,request.headers.get('range'));
    return new Response(response.data,{status:response.status,headers:{
     ...response.headers,'Access-Control-Allow-Origin':'http://127.0.0.1:' + port,
    }});
   }
   if (url.origin === 'https://orbit-test-provider.example.net') {
    const headers = {
     'Access-Control-Allow-Origin':'http://127.0.0.1:' + port,
     'Access-Control-Allow-Methods':'GET, OPTIONS',
     'Access-Control-Allow-Headers':'Range',
    };
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (url.pathname === '/catalog') {
     providerRequests.push({type:'catalog',query:url.searchParams.get('q')});
     return Response.json({titles:[{
      ref:'movie-1',name:'Mapped Fixture Movie',summary:'Description from the browser provider',
      video:url.origin + '/authorized.webm',
     },{
      ref:'movie-2',name:'Mapped HLS Movie',summary:'An authorized clear HLS stream',
      video:url.origin + '/authorized.m3u8',
     }]},{headers});
    }
    if (/^\/authorized(?:\.m3u8|[0-9]+\.ts)$/.test(url.pathname)) {
     const filename = url.pathname.slice(1);
     providerRequests.push({type:'hls',filename});
     headers['Content-Type'] = filename.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
     return new Response(fs.readFileSync(path.join(directory,filename)),{headers});
    }
    if (url.pathname === '/authorized.webm') {
     providerRequests.push({type:'video',url:request.url});
     const response = videoResponse(video,request.headers.get('range'));
     return new Response(response.data,{status:response.status,headers:{...headers,...response.headers}});
    }
    return new Response(null,{status:404,headers});
   }
   if (url.hostname !== 'image.tmdb.org' || !(url.pathname.endsWith('.svg') || url.pathname.endsWith('/fixture-episode-still.jpg'))) {
    return new Response(null,{status:404});
   }
   const poster = url.pathname.endsWith('poster.svg');
   return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="${poster ? 300 : 960}" height="${poster ? 450 : 540}" viewBox="0 0 960 540" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="sky" x2=".8" y2="1"><stop stop-color="#0a244a"/><stop offset="1" stop-color="#ae5040"/></linearGradient></defs><rect width="960" height="540" fill="url(#sky)"/><circle cx="650" cy="240" r="120" fill="#ffb586"/><path fill="#121634" d="M0 540V420L190 274l160 132 150-100 169 91 126-154 165 163v134z"/></svg>`,{headers:{'Content-Type':'image/svg+xml'}});
  });
  await window.loadURL('about:blank');
  const debug = window.webContents.debugger;
  debug.attach('1.3');
  if (restartVideo) await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(window,'showDirectoryPicker',{
   configurable:true,value:async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Fixture Downloads',{create:true}),
  })`});
  const fakeDownloadPicker = `{
    const files = new Map();
    window.orbitFixtureDownloads = files;
    Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:async () => ({
     name:'Fixture Downloads',
     async getFileHandle(filename,options) {
      if (!files.has(filename) && !options?.create) throw new DOMException('Missing file','NotFoundError');
      if (!files.has(filename)) files.set(filename,new File([],filename,{type:'video/webm',lastModified:1}));
      return {
       async getFile() {return files.get(filename);},
       async isSameEntry() {return files.has(filename);},
       async createWritable() {
        const chunks = [];
        return {
         async write(chunk) {chunks.push(chunk.slice());},
         async close() {files.set(filename,new File(chunks,filename,{type:'video/webm',lastModified:1}));},
         async abort() {},
        };
       },
      };
     },
     async removeEntry(filename) {files.delete(filename);},
    })});
    true;
   }`;
  const js = async source => {
   try {return await window.webContents.executeJavaScript(source);}
   catch (error) {throw Error('Browser action failed: ' + source,{cause:error});}
  };
  async function eventually(label, check, attempts = 100) {
   for (let attempt=0;attempt<attempts;attempt++) {
    if (await check()) return;
    await wait(75);
   }
   throw Error(label + '\n' + await js('document.body.innerText.slice(0,1200)'));
  }
  const shows = (source, attempts) => eventually(source,() => js(source),attempts);
  async function screenshot(label) {
   if (!process.env.ORBIT_STREAM_SCREENSHOTS) return;
   const target = path.resolve(process.env.ORBIT_STREAM_SCREENSHOTS);
   fs.mkdirSync(target,{recursive:true});
   const {data} = await debug.sendCommand('Page.captureScreenshot',{format:'png'});
   fs.writeFileSync(path.join(target,'orbit-stream-browser-' + label + '.png'),Buffer.from(data,'base64'));
  }
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  async function dragTimeline(position,preview) {
   const coordinates = await js(`(() => {
    const input = document.querySelector('[aria-label="Seek video"]');
    const {x,y,width,height} = input.getBoundingClientRect();
    const thumb = parseFloat(getComputedStyle(input).getPropertyValue('--player-thumb')) || 16;
    const point = value => x + thumb/2 + value/Number(input.max)*(width-thumb);
    return {from:point(Number(input.value)),to:point(${position}),y:y+height/2};
   })()`);
   const event = {button:'left',y:coordinates.y};
   await debug.sendCommand('Input.dispatchMouseEvent',{...event,type:'mousePressed',buttons:1,clickCount:1,x:coordinates.from});
   try {
    await debug.sendCommand('Input.dispatchMouseEvent',{...event,type:'mouseMoved',buttons:1,x:coordinates.to});
    await preview?.();
   } finally {
    await debug.sendCommand('Input.dispatchMouseEvent',{...event,type:'mouseReleased',buttons:0,clickCount:1,x:coordinates.to});
   }
  }
  const openVideoLibrary = async () => {
   await click('.web-stream-header .account-button');
   await shows(`[...document.querySelectorAll('.orbit-profile-actions button')].some(button => button.textContent.trim() === 'Video library')`);
   await js(`[...document.querySelectorAll('.orbit-profile-actions button')].find(button => button.textContent.trim() === 'Video library').click()`);
   await shows('Boolean(document.querySelector(".stream-video-library:modal"))');
  };
  const openWatchLater = async () => {
   await shows(`(() => {
    if (document.querySelector('.stream-watch-later-tools')) return true;
    document.querySelector('[aria-label="Watchlist"]')?.click();
    return false;
   })()`);
  };
  async function input(value) {
   await js(`{
    const field = document.querySelector('input[aria-label="Search movies, series, and your videos"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
   }`);
  }
  async function inputTorBoxSearch(value) {
   await js(`{
    const field = document.querySelector('input[aria-label="Search TorBox API"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
   }`);
  }
  const url = 'http://127.0.0.1:' + port + '/stream';
  await window.loadURL(url);
  await eventually('guest application hydrated',() => fixture.accountRequests() > 0);
  await shows('Boolean(document.querySelector(\'a[href="/stream/setup"]\'))');
  assert.equal(await js('Boolean(document.querySelector(".stream-source-buttons"))'),false);
  await openWatchLater();
  await shows('document.querySelector(".stream-watch-later-tools")?.innerText.includes("Open a video")');
  if (process.env.ORBIT_TEST_WATCH_HISTORY === '1') await shows('!document.body.innerText.includes("Watch history")');
  const {root} = await debug.sendCommand('DOM.getDocument');
  const {nodeId} = await debug.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector:'input[type=file]'});
  assert.ok(nodeId);
  await debug.sendCommand('DOM.setFileInputFiles',{nodeId,files:[file]});
  await shows('document.querySelector("video")?.readyState >= 2');
  async function fullScreenKey() {
   await js(`document.querySelector('[aria-label^="Video player:"]').focus()`);
   await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'f',code:'KeyF',windowsVirtualKeyCode:70});
   await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'f',code:'KeyF',windowsVirtualKeyCode:70});
  }
  await fullScreenKey();
  await shows('Boolean(document.fullscreenElement)');
  await fullScreenKey();
  await shows('!document.fullscreenElement');
  await click('[aria-label="Close video"]');
  await shows('!document.querySelector("video")');
  assert.equal(fixture.writes.length + fixture.starts.length,0);
  console.log('Passed guest local playback, keyboard full-screen transitions, and player close.');

  await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await js(`{
   const native = window.fixtureNativeVideo = {calls:[],restore:[]};
   const replace = (object,key,descriptor) => {
    const original = Object.getOwnPropertyDescriptor(object,key);
    native.restore.push(() => original ? Object.defineProperty(object,key,original) : delete object[key]);
    Object.defineProperty(object,key,{...descriptor,configurable:true});
   };
   replace(document,'fullscreenEnabled',{value:false});
   replace(document,'webkitFullscreenEnabled',{value:false});
   replace(document,'pictureInPictureEnabled',{value:false});
   const video = HTMLVideoElement.prototype;
   replace(video,'webkitSupportsFullscreen',{get(){return this.readyState >= 1;}});
   replace(video,'webkitDisplayingFullscreen',{get(){return native.fullscreen === this;}});
   replace(video,'webkitEnterFullscreen',{value() {
    native.calls.push('fullscreen:enter');
    native.fullscreen = this;
    this.dispatchEvent(new Event('webkitbeginfullscreen'));
   }});
   replace(video,'webkitExitFullscreen',{value() {
    native.calls.push('fullscreen:exit');
    native.fullscreen = undefined;
    this.dispatchEvent(new Event('webkitendfullscreen'));
   }});
   replace(video,'webkitSupportsPresentationMode',{value(mode) {
    return this.readyState >= 1 && ['inline','picture-in-picture'].includes(mode);
   }});
   replace(video,'webkitPresentationMode',{get(){return native.pip === this ? 'picture-in-picture' : 'inline';}});
   replace(video,'webkitSetPresentationMode',{value(mode) {
    native.calls.push('presentation:'+mode);
    native.pip = mode === 'picture-in-picture' ? this : undefined;
    this.dispatchEvent(new Event('webkitpresentationmodechanged'));
   }});
   true;
  }`);
  try {
   await debug.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
   const mobileDocument = await debug.sendCommand('DOM.getDocument');
   const mobileFile = await debug.sendCommand('DOM.querySelector',{nodeId:mobileDocument.root.nodeId,selector:'input[type=file]'});
   await debug.sendCommand('DOM.setFileInputFiles',{nodeId:mobileFile.nodeId,files:[file]});
   await shows('document.querySelector("video")?.readyState >= 2 && document.querySelector("video").playsInline');
   const player = 'document.querySelector(".orbit-browser-video")';
   const video = 'document.querySelector(".orbit-browser-video video")';
   const hasButton = label => shows(`Boolean(document.querySelector(${JSON.stringify('[aria-label="'+label+'"]')}))`);
   await hasButton('Full screen');
   await hasButton('Picture in Picture');
   await hasButton('Seek video');
   assert.deepEqual(await js('window.fixtureNativeVideo.calls'),[],'Opening a video stays inline without entering native presentation');
   assert.equal(await js('Boolean(document.fullscreenElement || document.pictureInPictureElement)'),false);
   const hasMediaSession = await js('Boolean(navigator.mediaSession && window.MediaMetadata)');
   if (hasMediaSession) {
    await shows(`navigator.mediaSession.metadata?.title === 'fixture' && navigator.mediaSession.metadata.artwork.some(art =>
     art.src === location.origin + '/orbit-brand-512.png' && art.sizes === '512x512' && art.type === 'image/png')`);
    assert.equal(await js(`(async () => {
     const artwork = new Image();
     artwork.src = location.origin + '/orbit-brand-512.png';
     await artwork.decode();
     return artwork.naturalWidth === 512 && artwork.naturalHeight === 512;
    })()`),true,'Now Playing artwork is a decodable same-origin image');
   }
   await screenshot('player-inline-no-native-fullscreen-390');
   await shows(`!${video}.paused && ${video}.currentTime > 0`);
   await click('.orbit-video-play');
   await js(`${video}.currentTime = 2; true;`);
   await shows(`${video}.paused && !${video}.seeking && ${video}.currentTime === 2`);
   await js(`window.fixtureNativeVideo.original = ${video}; window.fixtureNativeVideo.source = ${video}.currentSrc; true;`);
   const preservesVideo = `${video} === window.fixtureNativeVideo.original && ${video}.currentSrc === window.fixtureNativeVideo.source && ${video}.paused && ${video}.currentTime === 2`;
   await click('[aria-label="Full screen"]');
   await hasButton('Exit full screen');
   assert.equal(await js(`${preservesVideo} && ${video}.webkitDisplayingFullscreen`),true);
   await click('[aria-label="Exit full screen"]');
   await hasButton('Full screen');
   assert.equal(await js(`${preservesVideo} && !${video}.webkitDisplayingFullscreen`),true);
   await click('[aria-label="Picture in Picture"]');
   await hasButton('Exit Picture in Picture');
   assert.equal(await js(`${preservesVideo} && ${video}.webkitPresentationMode === 'picture-in-picture'`),true);
   await click('[aria-label="Exit Picture in Picture"]');
   await hasButton('Picture in Picture');
   assert.equal(await js(`${preservesVideo} && ${video}.webkitPresentationMode === 'inline'`),true);
   assert.deepEqual(await js('window.fixtureNativeVideo.calls'),[
    'fullscreen:enter','fullscreen:exit','presentation:picture-in-picture','presentation:inline',
   ]);
   await screenshot('player-phone-presentation-controls-390');
   await click('.orbit-video-play');
   const controls = visible => `${player}?.dataset.controls === ${JSON.stringify(visible ? 'visible' : 'hidden')}`;
   const point = fraction => js(`(() => {
    const box = ${video}.getBoundingClientRect();
    return {x:Math.round(box.left + box.width * ${fraction}),y:Math.round(box.top + box.height * .6)};
   })()`);
   const touch = async target => {
    await debug.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[target]});
    await debug.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   };
   const center = await point(.5);
   const right = await point(.9);
   const left = await point(.1);
   await shows(`${controls(true)} && !${video}.paused && ${video}.currentTime > 0`);
   await touch(center);
   await shows(`${controls(false)} && !${video}.paused`);
   await shows(`getComputedStyle(${player}).outlineStyle === 'none'`);
   await shows(`(() => {
    const play = ${player}.querySelector('.orbit-video-play');
    const box = play.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width/2,box.top + box.height/2);
    return hit && !hit.closest('.orbit-video-transport');
   })()`);
   await screenshot('player-controls-hidden-on-tap-390');
   await touch(center);
   await shows(`${controls(true)} && !${video}.paused`);
   await js(`${player}.focus(); true;`);
   await touch(center);
   await shows(controls(false));
   await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'m',code:'KeyM',windowsVirtualKeyCode:77});
   await debug.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'m',code:'KeyM',windowsVirtualKeyCode:77});
   await shows(`${controls(true)} && ${video}.muted && !${video}.paused`);

   await js(`${video}.currentTime = 3; true;`);
   await shows(`!${video}.seeking && ${video}.currentTime >= 3 && ${video}.currentTime < 5`);
   const beforeSkip = await js(`${video}.currentTime`);
   await touch(right);
   await touch(right);
   await shows(`!${video}.paused && !${video}.seeking && ${video}.currentTime > ${beforeSkip+9} && ${video}.currentTime < ${beforeSkip+11.5}`);
   await shows(controls(true));
   await click('.orbit-video-play');
   await shows(`${video}.paused && ${controls(true)}`);
   const stoppedAt = await js(`${video}.currentTime`);
   await touch(left);
   await touch(left);
   await shows(`${video}.paused && !${video}.seeking && Math.abs(${video}.currentTime - ${stoppedAt-10}) < .35`);
   await touch(center);
   await wait(3200);
   assert.equal(await js(`${video}.paused && ${controls(true)}`),true,'A paused video keeps the controls visible after a surface tap and inactivity');
   await screenshot('player-controls-visible-paused-390');

   await debug.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});
   await click('.orbit-video-play');
   await shows(`!${video}.paused && ${controls(true)}`);
   await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...center});
   await debug.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...center});
   await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...center});
   await shows(`${controls(false)} && !${video}.paused`);
   await debug.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:center.x+12,y:center.y});
   await shows(`${controls(true)} && !${video}.paused`);
   await click('[aria-label="Close video"]');
   await shows('!document.querySelector("video")');
   if (hasMediaSession) {
    await shows('navigator.mediaSession.metadata === null && navigator.mediaSession.playbackState === "none"');
    console.log('Passed Now Playing title, Orbit artwork and metadata cleanup.');
   }
   console.log('Passed inline playback with explicit WebKit fullscreen and Picture in Picture, and touch, mouse and keyboard player controls.');
  } finally {
   await debug.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});
   await js(`{
    window.fixtureNativeVideo.restore.reverse().forEach(restore => restore());
    delete window.fixtureNativeVideo;
   }`);
   await debug.sendCommand('Emulation.clearDeviceMetricsOverride');
  }

  await js(`localStorage.setItem('orbit-browser-catalog-providers-v1',JSON.stringify([{
   version:1,id:'fixture-provider',name:'Fixture Catalogue',origin:'https://orbit-test-provider.example.net',
   path:'/catalog',resultsPath:'titles',queryParameter:'q',auth:'none',mediaType:'movie',
   fields:{id:'ref',title:'name',description:'summary',playback:'video'},
  }]));`);
  await window.loadURL(url);
  await shows('document.body.innerText.includes("Mapped Fixture Movie")');
  await shows('!document.querySelector(\'a[href="/stream/setup"]\')');
  assert.ok(providerRequests.some(request => request.type === 'catalog'));
  await js(`[...document.querySelectorAll('.stream-poster')].find(button => button.textContent.includes('Mapped Fixture Movie')).click()`);
  await shows('document.querySelector("dialog[open]")?.innerText.includes("Description from the browser provider")');
  await click('dialog[open] .stream-primary');
  await shows('document.querySelector("video")?.readyState >= 2 && document.querySelector("video").crossOrigin === "anonymous"');
  assert.ok(providerRequests.some(request => request.type === 'video' && request.url === 'https://orbit-test-provider.example.net/authorized.webm'));
  await click('[aria-label="Close video"]');
  await shows('!document.querySelector("video")');
  await js(`[...document.querySelectorAll('.stream-poster')].find(button => button.textContent.includes('Mapped HLS Movie')).click()`);
  await shows('document.querySelector("dialog[open]")?.innerText.includes("An authorized clear HLS stream")');
  await click('dialog[open] .stream-primary');
  await shows('document.querySelector("video")?.readyState >= 2 && document.querySelector("video").currentTime > 0');
  assert.ok(providerRequests.some(request => request.type === 'hls' && request.filename.endsWith('.m3u8')));
  assert.ok(providerRequests.some(request => request.type === 'hls' && request.filename.endsWith('.ts')));
  await click('[aria-label="Close video"]');
  assert.equal(fixture.writes.length + fixture.starts.length,0);
  await js(`localStorage.removeItem('orbit-browser-catalog-providers-v1')`);
  console.log('Passed guest browser-local custom catalogue mapping, HTTPS/CORS video, and unencrypted HLS.');
 
  if (restartVideo) {
   await js(`(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('Legacy Downloads',{create:true});
    const handle = await directory.getFileHandle('Legacy – TorBox 90-7.webm',{create:true});
    const writable = await handle.createWritable();
    await writable.write(new Uint8Array([1,2,3]));
    await writable.close();
    const {size,lastModified} = await handle.getFile();
    const request = indexedDB.open('orbit-stream-downloads',1);
    request.onupgradeneeded = () => {
     const database = request.result;
     database.createObjectStore('folders',{keyPath:'owner'});
     database.createObjectStore('jobs',{keyPath:['owner','key']}).createIndex('owner','owner');
     database.createObjectStore('checkpoints',{keyPath:['owner','key']});
    };
    const database = await new Promise((resolve,reject) => {
     request.onsuccess = () => resolve(request.result);
     request.onerror = () => reject(request.error);
    });
    await new Promise(resolve => {
     const transaction = database.transaction('jobs','readwrite');
     transaction.objectStore('jobs').put({owner:'test-user',key:'torbox:90:7',video:{torrentId:90,fileId:7,title:'Legacy.webm'},
      folder:{id:'legacy',directory},state:'saved',verified:{size,lastModified}});
     transaction.oncomplete = resolve;
    });
    database.close();
   })()`);
  }
  fixture.signIn();
  await window.loadURL(url);
  await shows('Boolean(document.querySelector(\'a[href="/stream/setup"]\'))');
  fixture.setConfiguredProviders(['tmdb']);
  const originalProviderSettingsRequests = fixture.providerSettingsRequests();
  await window.loadURL(url);
  await eventually('Connected provider settings loaded',() => fixture.providerSettingsRequests() > originalProviderSettingsRequests);
  await shows('document.querySelectorAll(".stream-resume .stream-poster").length === 1');
  assert.equal(await js('Boolean(document.querySelector(\'a[href="/stream/setup"]\'))'),false);
  assert.equal(await js('Boolean(document.querySelector(".stream-source-buttons"))'),false);
  await openWatchLater();
  await shows(`['Open a video','TorBox videos','Watch history'].every(label =>
   document.querySelector('.stream-watch-later-tools').innerText.includes(label))`);
  await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await shows(`(() => {
   const area = document.querySelector('.stream-watch-later-tools').getBoundingClientRect();
   const dock = document.querySelector('.stream-dock').getBoundingClientRect();
   return document.documentElement.scrollWidth <= innerWidth && area.bottom < dock.top;
  })()`);
  assert.equal(await js(`Boolean(document.querySelector('.stream-attribution') ||
   document.querySelector('.stream-video-library[open]') || document.body.innerText.includes('Your library and sources'))`),false);
  await screenshot('watch-later-390');
  await openVideoLibrary();
  await shows(`document.querySelector('.stream-video-library:modal').getBoundingClientRect().right <= innerWidth &&
   document.querySelector('.stream-video-library:modal').innerText.includes('Personal storage')`);
  await click('[aria-label="Close video library"]');
  await shows(`!document.querySelector('.stream-video-library[open]') &&
   document.activeElement === document.querySelector('.web-stream-header .account-button')`);
  console.log('Passed mobile Watchlist cleanup, preserved library actions, and profile access to the video library.');
  if (torBoxArtworkEnabled) {
   await js(`{
    const button = [...document.querySelectorAll('.stream-source-buttons button')].find(button => button.textContent.includes('TorBox videos'));
    button.focus();
    button.click();
    document.querySelector('.web-stream').style.setProperty('--stream-safe-top','52px');
   }`);
   await shows(`(() => {
    const picker = document.querySelector('dialog.orbit-torbox[open]');
    const rows = [...picker?.querySelectorAll('[data-tor-box-file]') ?? []];
    return rows[0]?.querySelector('strong').textContent === 'Fresh Movie' &&
     rows[0]?.querySelector('img')?.naturalWidth > 0 &&
     rows[2]?.querySelector('img')?.naturalWidth > 0 &&
     rows[2].querySelector('.orbit-torbox-file-facts').textContent.includes('S02 E05') &&
     !rows[1]?.querySelector('img') && !rows[3]?.querySelector('img');
   })()`);
   assert.equal(await js('document.querySelector(".orbit-torbox-row").innerText.includes("WEB-DL.mkv")'),false);
   await click('.orbit-torbox-file-details summary');
   await shows('document.querySelector(".orbit-torbox-file-details[open]").innerText.includes("Fresh.Movie.2024.1080p.WEB-DL.mkv")');
   await click('.orbit-torbox-file-details summary');
   for (const [width,height] of [[320,720],[390,844],[1280,720]]) {
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await shows(`(() => {
     const panel = document.querySelector('dialog.orbit-torbox[open]');
     const button = panel.querySelector('.orbit-torbox-close').getBoundingClientRect();
     return panel.scrollWidth <= panel.clientWidth && (innerWidth > 650 || button.top >= 62) &&
      getComputedStyle(document.body).overflowY === 'hidden' && panel.matches(':modal');
    })()`);
    await screenshot('torbox-artwork-' + width);
   }
   await click('[aria-label="Close TorBox videos"]');
   await shows('!document.querySelector("dialog.orbit-torbox") && document.activeElement.textContent.trim() === "TorBox videos"');
   await js(`document.querySelector('.web-stream').style.removeProperty('--stream-safe-top')`);
   console.log('Passed TorBox title artwork, year disambiguation, episode labels, original file details, mobile safe areas and focus restoration.');
  }
  await debug.sendCommand('Emulation.clearDeviceMetricsOverride');
  await click('[aria-label="Home"]');
  await shows('!document.querySelector(".stream-watch-later-tools")');
  console.log('Passed setup visibility before and after adding an API and library actions under Watch Later.');
  if (process.env.ORBIT_TEST_IMDB_LOOKUP === '1') {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
   fixture.setCatalogueAvailable(false);
   await window.loadURL(url);
   await shows('document.querySelector(".stream-catalog-empty")?.innerText.includes("Look up IMDb ID")');
   await click('.stream-catalog-actions button');
   await shows('document.activeElement === document.querySelector(".stream-imdb-form input")');
   assert.equal(await js('document.querySelector(".stream-imdb-panel").innerText.includes("your TMDB connection")'),true);
   async function enterImdbId(value) {
    await js(`{
     const field = document.querySelector('.stream-imdb-form input');
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)});
     field.dispatchEvent(new Event('input',{bubbles:true}));
    }`);
    await shows('document.querySelector(".stream-imdb-form button[type=submit]")?.disabled === false');
    await click('.stream-imdb-form button[type=submit]');
   }
   await enterImdbId('https://example.test/title/tt0133093');
   await shows('document.querySelector(".stream-imdb-panel [role=status]")?.innerText.includes("Enter an IMDb title ID")');
   assert.deepEqual(fixture.imdbLookups,[]);
   await enterImdbId('tt1111111');
   await shows('document.querySelector(".stream-imdb-panel a")?.hash === "#stream-provider-keys"');
   await enterImdbId('tt2222222');
   await shows('document.querySelector(".stream-imdb-panel [role=status]")?.innerText.includes("no movie or series")');
   await enterImdbId('tt3333333');
   await eventually('First IMDb request started',() => fixture.imdbLookups.includes('tt3333333'));
   await enterImdbId('https://www.imdb.com/title/tt0133093/?ref_=fixture');
   await shows('document.querySelector(".stream-imdb-panel .stream-poster")?.innerText.includes("Fresh Movie")');
   await wait(775);
   assert.equal(await js('document.querySelector(".stream-imdb-panel .stream-poster")?.innerText.includes("Fresh Movie")'),true);
   await click('.stream-imdb-panel .stream-poster');
   await shows('document.querySelector("dialog[open].stream-title-dialog")?.getAttribute("aria-label") === "Fresh Movie"');
   await click('dialog[open].stream-title-dialog .stream-detail-back');
   await shows('!document.querySelector("dialog[open].stream-title-dialog")');
   await click('.stream-imdb-actions button[type=button]');
   assert.equal(await js('document.activeElement === document.querySelector(".stream-imdb-form input") && document.activeElement.value === ""'),true);
   await click('[aria-label="Close search"]');
   await shows('document.activeElement?.getAttribute("aria-label") === "Search titles" && Boolean(document.activeElement.closest(".stream-dock"))');
   await window.loadURL(url + '?lookup=imdb');
   await shows('Boolean(document.querySelector(".stream-imdb-panel input")) && !document.querySelector(".stream-search-mode")');
   await screenshot('imdb-lookup-390');
   fixture.setCatalogueAvailable(true);
   await window.loadURL(url);
   await shows('document.querySelectorAll(".stream-resume .stream-poster").length === 1');
   console.log('Passed IMDb selection, validation, TMDB recovery, stale request isolation, canonical title details and mobile focus.');
  }
  await shows('document.querySelector(".stream-resume").innerText.includes("Fresh Series S1 E2")');
  await shows('document.querySelector(".stream-feature h2")?.textContent === "Fresh Movie"');
  if (uiRefresh) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
   await shows('document.querySelector(".web-stream-header img[data-orbit-logo]")?.naturalWidth === 96');
   await shows('document.querySelector(".stream-feature-art img")?.currentSrc.endsWith("fixture-poster.svg")');
   await shows('document.querySelector(".stream-feature").getBoundingClientRect().top < 100');
   await shows(`document.querySelector('.stream-feature-eyebrow')?.textContent === "Featured" && document.querySelectorAll(".stream-feature-controls button[aria-current]").length === 1`);
   if (await js(`Boolean(document.querySelector('[aria-label="Pause featured rotation"]'))`)) {
    await click('[aria-label="Pause featured rotation"]');
   }
   await click('[aria-label="Show Fresh Series"]');
   await shows('document.querySelector(".stream-feature h2")?.textContent === "Fresh Series" && document.querySelectorAll(".stream-feature-art").length === 1 && document.querySelector(".stream-feature-art img")?.currentSrc.endsWith("fixture-series-poster.svg")');
   await click('[aria-label="Show Fresh Movie"]');
   await shows('document.querySelector(".stream-feature h2")?.textContent === "Fresh Movie"');
   await shows('document.querySelector(".stream-resume-art img")?.naturalWidth > 0');
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
   await shows('document.querySelector(".stream-feature-art img")?.currentSrc.endsWith("fixture-backdrop.svg")');
   console.log('Passed branded mobile header, portrait and landscape art, featured slide pairing, and Continue Watching artwork.');
  }
  if (discoveryEnabled) {
   await shows('document.querySelector(".stream-weekly-ranking ol")?.children.length === 9');
   await shows('document.querySelector(".stream-weekly-ranking")?.innerText.includes("TMDB")');
   await shows('document.querySelector(".stream-ranked-feature strong")?.textContent === "Fresh Movie"');
   await shows(`!!document.querySelector('time[datetime="${premiereDate}"]')`);
   for (const [width,height] of [[320,720],[390,844],[1280,720]]) {
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await js('document.querySelector(".stream-weekly-ranking").scrollIntoView()');
    await shows('document.querySelector(".stream-ranked-feature").innerText.includes("Fixture Lead")');
    await shows('document.querySelector(".stream-ranked-actions a")?.href === "https://www.youtube.com/watch?v=Nv123456789"');
    await shows('document.documentElement.scrollWidth <= innerWidth && document.querySelector(".stream-ranked-feature").getBoundingClientRect().right <= innerWidth');
    await screenshot('weekly-ranking-' + width);
   }
   await click('.stream-ranked-actions button');
   await shows('document.querySelector("dialog[open]")?.getAttribute("aria-label") === "Fresh Movie"');
   await js(`{
    document.querySelector('dialog[open] .stream-detail-back').click();
    document.querySelector('time[datetime="${premiereDate}"]').closest('button').click();
   }`);
   await shows('document.querySelector("dialog[open]")?.getAttribute("aria-label") === "Fixture Upcoming Series"');
   await shows('Boolean(document.querySelector("dialog[open] .orbit-episode-item summary"))');
   await click('dialog[open] .orbit-episode-item summary');
   assert.equal(await js('Boolean(document.querySelector("dialog[open] .orbit-episode-description button"))'),false);
   await click('dialog[open] .stream-detail-back');
   await js('window.scrollTo(0,0)');
   console.log('Passed attributed weekly ranking, official trailer link, premiere metadata, and spotlight layout at 3 viewport sizes.');
  }
  for (const [width,height] of [[320,720],[390,844],[399,986],[430,932],[768,1024],[1024,768],[1280,720],[1366,768],[1487,1058],[1920,1080],[2560,1440],[3840,2160],[2560,1080],[844,390]]) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
   await shows('document.documentElement.scrollWidth <= innerWidth && document.querySelector(".stream-dock").getBoundingClientRect().right <= innerWidth');
   if (width === 1280) await shows('document.querySelector(".stream-feature-actions button").getBoundingClientRect().bottom <= innerHeight');
   if ([390,399,1280,1487].includes(width)) await screenshot(width);
  }
  console.log('Passed browser layout bounds at 14 viewport sizes with the featured action visible at 1280 × 720.');
  if (uiRefresh) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
   await js(`localStorage.setItem('orbit-interface-mode-v1','tv'); window.dispatchEvent(new Event('orbit-interface-change')); true;`);
   await shows(`document.documentElement.dataset.orbitInterface === "tv" && !document.fullscreenElement &&
    Number.parseFloat(getComputedStyle(document.querySelector('.stream-dock button')).minHeight) >= 52`);
   await shows(`document.querySelector('.stream-mode-switch').getBoundingClientRect().bottom <=
    document.querySelector('.stream-dock button').getBoundingClientRect().top`);
   await screenshot('tv-1920');
   await click('[aria-label="Search titles"]');
   await shows('Boolean(document.querySelector("[data-tv-search] .stream-tv-keyboard"))');
   await js(`{
    const letterKeys = [...document.querySelectorAll('.stream-tv-key-grid button')];
    for (const character of "FRESH") letterKeys.find(key => key.textContent === character).click();
   }`);
   await shows('document.querySelector("[data-stream-search-input]").value === "FRESH" && document.body.innerText.includes("Catalogue results")');
   await screenshot('tv-search-1920');
   await click('[aria-label="Close search"]');
   await js(`localStorage.removeItem('orbit-interface-mode-v1'); window.dispatchEvent(new Event('orbit-interface-change')); true;`);
  }

  await shows('document.querySelector(".stream-genre-card")?.innerText === "Drama"');
  await click('.stream-genre-card');
  await shows('[...document.querySelectorAll(".stream-catalog-filters select")].some(select => select.value === "18")');
  await click('[aria-label="Home"]');

  await window.loadURL(new URL('/settings#providers',url).href);
  await shows('document.body.innerText.includes("Stream homepage") && document.querySelector(".stream-home-row-settings select option")?.textContent === "Drama"');
  await js(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Add homepage row').click()`);
  await shows('[...document.querySelectorAll(".stream-home-row-settings legend")].some(legend => legend.textContent === "New row")');
  await js(`{
   const row = [...document.querySelectorAll('.stream-home-row-settings')].find(fieldset => fieldset.querySelector('legend').textContent === 'New row');
   const title = row.querySelector('input[type=text],input:not([type])');
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(title,'Fixture TV row');
   title.dispatchEvent(new Event('input',{bubbles:true}));
   const media = [...row.querySelectorAll('select')].find(select => select.parentElement.textContent.startsWith('Media type'));
   media.value = 'tv';
   media.dispatchEvent(new Event('change',{bubbles:true}));
   row.closest('form').querySelector('input[type=checkbox]').click();
  }`);
  await js(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Save homepage').click()`);
  await shows('document.body.innerText.includes("Homepage saved.")');
  await window.loadURL(url);
  await shows(`(() => {
   const row = [...document.querySelectorAll('.stream-media-section')].find(section => section.querySelector('h2')?.textContent === 'Fixture TV row');
   return row?.textContent.includes('Fresh Series') && !row.textContent.includes('Fresh Movie');
  })()`);
  await js(`localStorage.removeItem('orbit-stream-home-layout-v1')`);
  await window.loadURL(url);
  console.log('Passed custom homepage row creation, persistence, and media-type filtering.');

  await shows('Boolean(document.querySelector(".stream-resume .stream-poster"))');
  if (uiRefresh) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
   await click('[aria-label="Search titles"]');
   await shows(`document.activeElement === document.querySelector("#stream-title-search input") &&
    document.querySelectorAll('.stream-dock > button:not(.stream-desktop-nav)').length === 3 &&
    getComputedStyle(document.querySelector(".stream-dock")).display !== "none" &&
    document.querySelector('.stream-dock [aria-current=page]')?.getAttribute("aria-label") === "Search titles"`);
   const cleanSearch = `!document.querySelector('.stream-search-mode,.stream-search-filters,.stream-search-layout,.stream-recent-searches,.stream-attribution') &&
    getComputedStyle(document.querySelector('.stream-video-library')).display === 'none' &&
    !document.body.innerText.includes('Enter at least two characters')`;
   await shows(cleanSearch);
   await screenshot('search-empty-390');
   await input('f');
   await shows(cleanSearch);
   await input('clear fixture');
   await click('[aria-label="Clear search"]');
   await shows(cleanSearch);
   await shows('document.activeElement.value === "" && document.activeElement.matches("#stream-title-search input")');
   await click('[aria-label="Close search"]');
   await shows('document.activeElement.getAttribute("aria-label") === "Search titles" && getComputedStyle(document.querySelector(".stream-dock")).display !== "none"');
  }
  await click('[aria-label="Search titles"]');
  await shows('Boolean(document.querySelector("#stream-title-search input"))');
  await input('obsolete');
  await eventually('delayed obsolete request',() => fixture.queries.some(entry => entry.query === 'obsolete'));
  await input('fresh');
  await shows('document.body.innerText.includes("Catalogue results") && document.body.innerText.includes("Fresh Movie") && document.body.innerText.includes("Fresh Series")');
  await shows(`!document.querySelector('.stream-search-mode,.stream-search-filters') &&
   getComputedStyle(document.querySelector('.stream-video-library')).display === 'none'`);
  await wait(1300);
  await shows('!document.body.innerText.includes("Obsolete Result")');
  if (uiRefresh) await screenshot('search-390');
  await js(`[...document.querySelectorAll(".stream-poster")].find(button => button.innerText.includes("Fresh Series")).click()`);
  await shows('document.querySelector("dialog[open]")?.innerText.includes("Second chapter")');
  await shows('document.querySelector("dialog[open]").innerText.includes("A fixture title description.")');
  if (process.env.ORBIT_TEST_SEARCH_FILTERS === '1') {
   await js(`[...document.querySelectorAll('dialog[open] summary')].find(element=>element.textContent==='Where to watch').click()`);
   await shows(`[...document.querySelectorAll('dialog[open] details')].some(element=>element.querySelector('summary')?.textContent==='Where to watch' && !!element.querySelector('select'))`);
   await js(`(() => {
    const panel = [...document.querySelectorAll('dialog[open] details')].find(element=>element.querySelector('summary')?.textContent==='Where to watch');
    const region = panel.querySelector('select');
    region.value='US';
    region.dispatchEvent(new Event('change',{bubbles:true}));
   })()`);
   await shows('document.querySelector("dialog[open]")?.innerText.includes("Fixture Service")');
   await shows('document.querySelector("dialog[open]")?.innerText.includes("JustWatch")');
  }
  for (const width of [390,1280]) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false});
   await shows('document.querySelector("dialog[open]").getBoundingClientRect().right <= innerWidth && getComputedStyle(document.body).overflowY === "hidden"');
   await screenshot('details-' + width);
  }
  await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await js(`document.querySelector('.web-stream').style.setProperty('--stream-safe-top','52px')`);
  await shows(`document.querySelector('dialog[open]').getBoundingClientRect().top >= 52 &&
   document.querySelector('dialog[open] .stream-detail-back').getBoundingClientRect().top >= 64`);
  await screenshot('details-safe-area-390');
  await js(`document.querySelector('.web-stream').style.removeProperty('--stream-safe-top')`);
  if (uiRefresh) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
   await click('dialog[open] .orbit-title-actions button[aria-controls]');
   await shows('document.activeElement.matches(".orbit-episode-heading h3")');
   await click('dialog[open] [aria-label="Card view"]');
   await shows('Boolean(document.querySelector(".orbit-episode-items[data-view=cards]"))');
   await shows(`document.querySelector('[aria-label="Card view"]').getAttribute('aria-pressed') === 'true' &&
    getComputedStyle(document.querySelector('[aria-label="Card view"]')).boxShadow !== 'none' &&
    parseFloat(getComputedStyle(document.querySelector('.orbit-season-select select')).paddingRight) >= 36`);
   await screenshot('episode-cards-390');
   await click('dialog[open] [aria-label="List view"]');
   await shows('Boolean(document.querySelector(".orbit-episode-items[data-view=list]"))');
   console.log('Passed mobile search focus, clear and return, and the episode jump with both presentation modes.');
  }
  await shows('document.querySelector("dialog[open] button[aria-pressed=false]")?.innerText.includes("Add to watchlist")');
  await click('dialog[open] button[aria-pressed=false]');
  await shows('document.querySelector("dialog[open] button[aria-pressed=true]")?.innerText.includes("Remove from watchlist")');
  await click('dialog[open] button');
  await shows('!document.querySelector("dialog[open]") && getComputedStyle(document.body).overflowY !== "hidden"');
  await window.loadURL(url);
  await openWatchLater();
  await shows('document.querySelector(".stream-poster-grid .stream-poster")?.innerText.includes("Fresh Series")');
  await js('[...document.querySelectorAll(".stream-view-filters button")].find(button => button.textContent === "Movies").click()');
  await shows('document.querySelector(".stream-watch-later [role=status]")?.textContent === "No saved titles match these filters."');
  await js('[...document.querySelectorAll(".stream-watch-later button")].find(button => button.textContent === "Clear filters").click()');
  await shows('document.querySelector(".stream-poster-grid .stream-poster")?.innerText.includes("Fresh Series")');
  await click('.stream-poster-grid .stream-poster');
  await shows('document.querySelector("dialog[open] button[aria-pressed=true]")?.innerText.includes("Remove from watchlist")');
  await click('dialog[open] button[aria-pressed=true]');
  await click('dialog[open] button');
  await shows('document.body.innerText.includes("Your saved movies and series will appear here")');
  await click('[aria-label="Home"]');
  await js('[...document.querySelectorAll(".stream-catalogue-tabs button")].find(button => button.textContent === "Movies").click()');
  await click('[aria-label="Search titles"]');
  const priorMoviesSearch = fixture.queries.length;
  await input('fresh');
  await eventually('all media from the Movies page',() => fixture.queries.slice(priorMoviesSearch).some(entry => entry.query === 'fresh' && entry.kind === 'all'));
  await shows('document.querySelector(".stream-search-results").innerText.includes("Fresh Series")');
  await click('[aria-label="Close search"]');
  await shows('document.querySelector(".stream-view-heading h2")?.textContent === "Movies"');
  await js('[...document.querySelectorAll(".stream-catalogue-tabs button")].find(button => button.textContent === "TV Shows").click()');
  const priorSeriesSearch = fixture.queries.length;
  await click('[aria-label="Search titles"]');
  await shows('document.querySelector("#stream-title-search input")?.value === "fresh"');
  await eventually('all media from the TV Shows page',() => fixture.queries.slice(priorSeriesSearch).some(entry => entry.query === 'fresh' && entry.kind === 'all'));
  await shows('document.querySelector(".stream-search-results").innerText.includes("Fresh Movie")');
  await window.loadURL(url);
  console.log('Passed debounced movie and series search, stale response protection, responsive series details, and watchlist persistence and removal.');

  await shows('document.querySelectorAll(".stream-resume .stream-poster").length === 1');
  await click('.stream-resume .stream-poster');
  await shows('document.querySelector("video")?.currentTime >= 4');
  async function pauseAt(second) {
   await js(`(async () => {
    const video = document.querySelector("video");
    video.currentTime = ${second};
    await video.play();
   })()`);
   await shows(`(() => {
    const video = document.querySelector("video");
    return video && !video.seeking && video.played.length > 0 && video.currentTime >= ${second};
   })()`);
   await js('document.querySelector("video").pause()');
  }
  await pauseAt(9);
  for (const [width,height] of [[390,844],[1280,720]]) {
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
   await shows(`(() => {
    const player = document.querySelector(".orbit-browser-video");
    const rect = player.getBoundingClientRect();
    return rect.x === 0 && rect.y === 0 && rect.width === innerWidth && rect.height === innerHeight;
   })()`);
   await screenshot('player-' + width);
  }
  await eventually('first playback progress',() => fixture.writes.some(({position}) => position >= 8));
  const first = fixture.starts[0];
  assert.equal(first.id,'episode-2');
  const previousWrites = fixture.writes.length;
  await click('[aria-label="Close video"]');
  await shows('!document.querySelector("video")');
  await click('.stream-resume .stream-poster');
  await shows('document.querySelector("video")?.currentTime >= 8');
  assert.notEqual(fixture.starts[1].token,first.token);
  await pauseAt(12);
  await eventually('new playback progress token',() => fixture.writes.slice(previousWrites).some(body => body.playbackSession === fixture.starts[1].token && body.position >= 11));
  await click('.orbit-video-footer-row button[aria-expanded=false]');
  await shows('document.querySelector(".orbit-video-episodes [aria-current=true]")?.getAttribute("aria-label") === "Fresh Series S1 E2"');
  await click('.orbit-video-episodes button[aria-label="Fresh Series S1 E1"]');
  await shows(`document.querySelector('video[aria-label="Fresh Series S1 E1"]')?.currentTime >= 3`);
  await shows('!document.querySelector(".orbit-video-episodes") && document.querySelector(".orbit-browser-video").getBoundingClientRect().height === innerHeight');
  async function finishEpisode() {
   await js(`(async () => {
    const video = document.querySelector("video");
    video.currentTime = video.duration - 0.35;
    await video.play();
    return true;
   })()`);
   await shows('document.querySelector("video")?.ended');
  }
  await finishEpisode();
  await shows('!document.querySelector(".orbit-video-autoplay")');
  await click('.orbit-video-footer-row button[aria-expanded=false]');
  await shows('document.querySelector(".orbit-autoplay-option input")?.checked === false');
  await click('.orbit-autoplay-option input');
  await shows('localStorage.getItem("orbit-stream-autoplay") === "true"');
  await click('.orbit-video-episodes header button');
  await finishEpisode();
  await shows('document.querySelector(".orbit-video-autoplay [role=status]")?.textContent.includes("Next episode in")');
  await click('.orbit-video-autoplay button:last-child');
  await wait(1150);
  await shows(`document.querySelector('video[aria-label="Fresh Series S1 E1"]')?.ended && !document.querySelector(".orbit-video-autoplay")`);
  await finishEpisode();
  await shows('Boolean(document.querySelector(".orbit-video-autoplay"))');
  await shows(`document.querySelector('video[aria-label="Fresh Series S1 E2"]')?.currentTime >= 11`,220);
  assert.equal(fixture.starts.at(-1).id,'episode-2');
  await shows(`Boolean(document.querySelector('[aria-label="Next episode"]'))`);
  await click('.orbit-video-footer-row button[aria-expanded=false]');
  await click('.orbit-autoplay-option input');
  await shows('localStorage.getItem("orbit-stream-autoplay") === "false"');
  await click('.orbit-video-episodes header button');
  await finishEpisode();
  await click('[aria-label="Close video"]');
  await shows('document.querySelector(".stream-resume .stream-poster")?.textContent.includes("Fresh Series S2 E1")');
  await click('.stream-resume .stream-poster');
  await shows(`document.querySelector('video[aria-label="Fresh Series S2 E1"]')?.readyState >= 2`);
  assert.equal(fixture.starts.at(-1).id,'episode-3');
  assert.deepEqual(fixture.rejected,[]);
  await click('[aria-label="Close video"]');
  await click('.stream-resume-options');
  await click('.stream-resume-dismiss');
  await shows('!document.querySelector(".stream-resume")');
  await window.loadURL(url);
  await shows('document.body.innerText.includes("Fresh Movie") && !document.querySelector(".stream-resume")');
  assert.ok(fixture.items.every(item => item.dismissed));
  console.log('Passed one card per series, progress persistence, replay sessions, in-player episode switching, default-off autoplay, countdown cancellation, automatic next-episode playback, verified cross-season continuation, and dismissal across reload.');
  if (process.env.ORBIT_TEST_WATCH_HISTORY === '1') {
   await openWatchLater();
   await js(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Watch history').click()`);
   await shows(`(() => {
    const dialog = document.querySelector('.orbit-watch-history[open]');
    return dialog?.innerText.includes('Fresh Series S1 E1') && dialog.innerText.includes('Fresh Series S1 E2');
   })()`);
   await js(`{
    const select = document.querySelector('.orbit-watch-history select');
    select.value = 'completed';
    select.dispatchEvent(new Event('change',{bubbles:true}));
   }`);
   await shows('document.querySelectorAll(".orbit-watch-history-list li").length === 2');
   await shows(`[...document.querySelectorAll('.orbit-watch-history-list strong')].map(title => title.textContent).join('|') === 'Fresh Series S1 E2|Fresh Series S1 E1'`);
   for (const [width,height] of [[390,844],[1280,720]]) {
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await shows(`(() => {
     const bounds = document.querySelector(".orbit-watch-history").getBoundingClientRect();
     return Math.abs(bounds.left + bounds.width / 2 - innerWidth / 2) < 2 &&
      bounds.right <= innerWidth && getComputedStyle(document.body).overflowY === "hidden";
    })()`);
    await screenshot('watch-history-' + width);
   }
   await js(`{
    const field = document.querySelector('[aria-label="Search viewing history"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Fresh Series S1 E1');
    field.dispatchEvent(new Event('input',{bubbles:true}));
   }`);
   await shows('document.querySelectorAll(".orbit-watch-history-list li").length === 1');
   await click('[aria-label="Close watch history"]');
   await shows('!document.querySelector(".orbit-watch-history[open]") && document.activeElement?.textContent.trim() === "Watch history"');
   console.log('Passed account watch history with separate completed episodes after Continue Watching dismissal and restored focus.');
  }
  if (process.env.ORBIT_TEST_TORBOX === '1') {
   const clickText = (scope,text) => js(`[...document.querySelectorAll(${JSON.stringify(scope)})].find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
   await click('[aria-label="Home"]');
   await clickText('.stream-feature-actions button','More info');
   await shows('document.querySelector("dialog[open]")?.getAttribute("aria-label") === "Fresh Movie"');
   await click('dialog[open] .stream-primary');
   await shows('document.querySelector("dialog[open] .stream-source-search-status")?.innerText.includes("No playable match was found in your connected library")');
   assert.equal(await js('Boolean(document.querySelector(".orbit-torbox") || document.querySelector(".stream-video-library[open] .web-stream-form"))'),false);
   await clickText('.stream-source-actions button','Browse TorBox files');
   await shows('document.querySelector(".orbit-torbox")?.innerText.includes("Choose a TorBox file") && document.querySelector(".orbit-torbox").textContent.includes("Fixture TorBox Feature.webm")');
   assert.deepEqual(fixture.torBoxLookups[0],{title:'Fresh Movie',year:2024});
   for (const [width,height] of [[390,844],[1280,720]]) {
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await js('document.querySelector(".orbit-torbox").scrollIntoView({block:"center",behavior:"instant"})');
    await shows('document.querySelector(".orbit-torbox").getBoundingClientRect().right <= innerWidth');
    await screenshot('torbox-chooser-' + width);
   }
   await clickText('.orbit-torbox button','Load next TorBox page');
   await shows('document.querySelector(".orbit-torbox")?.textContent.includes("Fixture TorBox Second Page.webm")');
   assert.deepEqual(fixture.torBoxLists.slice(0,2),[0,30]);
   await click('[aria-label="Use Fixture TorBox Second Page.webm"]');
   await shows('document.body.innerText.includes("Fixture source unavailable.")');
   assert.equal(fixture.savedSources.length,0);
   await click('[aria-label="Use Fixture TorBox Feature.webm"]');
   await shows(`document.querySelector('video[aria-label="Fresh Movie"]')?.readyState >= 2`);
   assert.deepEqual(fixture.savedSources[0],{title:'Fresh Movie',torbox:{torrentId:47,fileId:3},catalogKey:'tmdb:movie:201'});
   assert.equal(fixture.items.find(item => item.title === 'Fresh Movie').url,'torbox:47:3');
   assert.equal(await js('document.querySelector("video").currentSrc'),fixture.torBoxLinks[0].url);
   await click('[aria-label="Close video"]');
   await window.loadURL(url);
   await shows('document.querySelector(".stream-feature-actions")?.innerText.includes("More info")');
   await clickText('.stream-feature-actions button','More info');
   await shows('/^(Play|Resume)$/.test(document.querySelector("dialog[open] .stream-primary")?.textContent.trim() ?? "")');
   await click('dialog[open] .stream-primary');
   await shows(`document.querySelector('video[aria-label="Fresh Movie"]')?.readyState >= 2`);
   assert.equal(fixture.savedSources.length,1);
   assert.equal(fixture.torBoxLinks.length,2);
   assert.notEqual(fixture.torBoxLinks[0].url,fixture.torBoxLinks[1].url);
   assert.equal(await js('document.querySelector("video").currentSrc'),fixture.torBoxLinks[1].url);
   await click('[aria-label="Close video"]');
   await openWatchLater();
   await clickText('.stream-source-buttons button','TorBox videos');
   await shows('Boolean(document.querySelector(".orbit-torbox-tools button"))');
   await clickText('.orbit-torbox-tools button','Use a direct link');
   const direct = 'https://orbit-test-provider.example.net/authorized.webm';
   await js(`{
    const form = document.querySelector('.web-stream-form');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    for (const [input,value] of [[form.querySelector('input:not([type])'),'Direct Fixture'],[form.querySelector('input[type=url]'),${JSON.stringify(direct)}]]) {
     set.call(input,value);
     input.dispatchEvent(new Event('input',{bubbles:true}));
    }
   }`);
   await clickText('.web-stream-form button','Add to library');
   await shows(`Boolean(document.querySelector('[aria-label="Play Direct Fixture"]'))`);
   await click('[aria-label="Play Direct Fixture"]');
   await shows(`document.querySelector('video[aria-label="Direct Fixture"]')?.readyState >= 2`);
   assert.equal(await js('document.querySelector("video").currentSrc'),direct);
   assert.equal(fixture.torBoxLinks.length,2);
   assert.equal(fixture.savedSources[1].url,direct);
   await click('[aria-label="Close video"]');
   console.log('Passed inline TorBox no-match handling, optional file and link selection, pagination, and saved-source replay.');
   if (restartVideo) {
    const folderTest = await js(`(async () => {
     try {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('Fixture Downloads',{create:true});
      Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:async () => folder});
      return {name:folder.name};
     } catch(error) {
      return {error:error.name + ': ' + error.message,secure:isSecureContext,origin:location.origin};
     }
    })()`);
    assert.deepEqual(folderTest,{name:'Fixture Downloads'});
    const section = 'section[aria-label="TorBox downloads"]';
    const downloadRow = `([...document.querySelectorAll('${section} li')].find(row => row.querySelector('strong')?.textContent === 'Fixture TorBox Feature.webm'))`;
    await clickText('.stream-source-buttons button','TorBox videos');
    await shows(`Boolean(document.querySelector('${section} button'))`);
    await clickText(section + ' button','Choose download folder');
    await shows(`document.querySelector('${section}')?.innerText.includes("Fixture Downloads")`);
    const saveClip = '[aria-label="Save Fixture TorBox Feature.webm to folder"]';
    await shows(`Boolean(document.querySelector(${JSON.stringify(saveClip)}))`);
    await click(saveClip);
    await shows(`Number(${downloadRow}?.querySelector('progress')?.value) >= 512*1024`,180);
    await clickText(section + ' button','Pause');
    await shows(`${downloadRow}?.innerText.includes('paused')`);
    await shows(`new Promise(resolve => {
     const open = indexedDB.open('orbit-stream-downloads');
     open.onsuccess = () => {
      const db=open.result, read = db.transaction('jobs').objectStore('jobs').getAll();
      read.onsuccess = () => {
       const stored = read.result;
       db.close();
       resolve(stored.some(job => job.state==='paused' && job.key==='torbox:47:3' && !('url' in job)));
      };
     };
    })`);
    await window.loadURL(url);
    await openWatchLater();
    await shows(`${downloadRow}?.innerText.includes('paused')`);
    await clickText(section + ' button','Resume');
    await shows(`${downloadRow}?.innerText.includes('saved')`,200);
    assert.deepEqual(resumeRanges,[null,'bytes=524288-']);
    const actual = await js(`(async () => {
     const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Fixture Downloads');
     for await (const entry of dir.values()) {
      const file=await entry.getFile();
      const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      return [...new Uint8Array(hash)].map(value=>value.toString(16).padStart(2,'0')).join('');
     }
    })()`);
    assert.equal(actual,require('node:crypto').createHash('sha256').update(restartVideo).digest('hex'));
    await js(`document.querySelector('section[aria-label="TorBox downloads"]').scrollIntoView({block:'center',behavior:'instant'})`);
    await screenshot('download-resumed');
    await js(`(async () => {
     const root = await navigator.storage.getDirectory();
     const directory = await root.getDirectoryHandle('Fixture Downloads');
     const privateCopies = await root.getDirectoryHandle('orbit-download-parts-v1',{create:true});
     const open = indexedDB.open('orbit-stream-downloads');
     const database = await new Promise(resolve => {open.onsuccess = () => resolve(open.result);});
     for (const [owner,torrentId,title] of [['test-user',91,'Inactive fixture'],['test-user',92,'Active fixture'],['other-profile',91,'Other account fixture']]) {
      const key = 'torbox:' + torrentId + ':3';
      const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([owner,key])));
      const name = [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2,'0')).join('');
      const file = await privateCopies.getFileHandle(name,{create:true});
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(1024));
      await writable.close();
      await new Promise(resolve => {
       const transaction = database.transaction(['checkpoints','jobs'],'readwrite');
       transaction.objectStore('checkpoints').put({owner,key,tag:'"staged"',size:2048,type:'video/webm'});
       transaction.objectStore('jobs').put({owner,key,video:{torrentId,fileId:3,title},folder:{id:'fixture',directory},state:'paused'});
       transaction.oncomplete = resolve;
      });
     }
     database.close();
    })()`);
    await window.loadURL(url);
    await openWatchLater();
    await shows(`${downloadRow}?.innerText.includes('saved')`);
    await js(`new Promise(locked => {
     navigator.locks.request('orbit-download:test-user:torbox:92:3',() => new Promise(release => {
      window.releaseFixtureStage = release;
      locked();
     }));
    })`);
    await click('.stream-download-retention > summary');
    await js(`{
     const days = document.querySelectorAll('.stream-download-retention select')[1];
     days.value = '30';
     days.dispatchEvent(new Event('change',{bubbles:true}));
    }`);
    await shows(`JSON.parse(localStorage.getItem('orbit-download-retention:test-user'))?.days === 30`);
    await shows(`document.querySelector('.stream-download-retention p:nth-of-type(2)')?.innerText.includes('1 inactive copy · 1 KiB · 1 in use') &&
     document.querySelector('.stream-download-retention button')?.disabled === false`);
    await clickText(section + ' button','Clear inactive partial copies');
    await shows(`document.querySelector('.stream-download-retention')?.innerText.includes('1 partial copy cleared.')`);
    assert.equal(await js(`(async () => {
     const parts = await (await navigator.storage.getDirectory()).getDirectoryHandle('orbit-download-parts-v1');
     let count=0;
     for await (const entry of parts.values()) {if ((await entry.getFile()).size === 1024) count++;}
     return count;
    })()`),2,'the locked transfer and the other account must keep their partial bytes');
    const stillSaved = await js(`(async () => {
     const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Fixture Downloads');
     for await (const entry of folder.values()) {
      const file = await entry.getFile();
      const checksum = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      return [...new Uint8Array(checksum)].map(value => value.toString(16).padStart(2,'0')).join('');
     }
    })()`);
    assert.equal(stillSaved,actual,'cleaning the browser cache must preserve completed files');
    await js(`document.querySelector('.stream-download-retention').scrollIntoView({block:'center',behavior:'instant'})`);
    await screenshot('download-cache-cleaned');
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await js(`document.querySelector('.stream-download-retention').scrollIntoView({block:'center',behavior:'instant'})`);
    await shows('document.documentElement.scrollWidth <= innerWidth');
    await screenshot('download-cache-cleaned-390');
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    await js('window.releaseFixtureStage()');
    const legacyCopy = await js(`new Promise(resolve => {
     const request = indexedDB.open('orbit-stream-downloads');
     request.onsuccess = () => {
      const database = request.result;
      const read = database.transaction('copies').objectStore('copies').get(['test-user','torbox:90:7','legacy']);
      read.onsuccess = () => {
       resolve(read.result?.filename);
       database.close();
      };
     };
    })`);
    assert.equal(legacyCopy,'Legacy – TorBox 90-7.webm');
    await js(`(async () => {
     const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Replacement Downloads',{create:true});
     Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:async () => folder});
    })()`);
    await clickText('.stream-source-buttons button','TorBox videos');
    await clickText(section + ' button','Change download folder');
    await shows(`document.querySelector('${section}')?.innerText.includes('Replacement Downloads')`);
    await shows(`Boolean(document.querySelector(${JSON.stringify(saveClip)}))`);
    await click(saveClip);
    await shows(`Number(${downloadRow}?.querySelector('progress')?.value) >= 512*1024`,180);
    await js(`[...${downloadRow}.querySelectorAll('button')].find(button => button.textContent === 'Cancel').click()`);
    await shows(`${downloadRow}?.innerText.includes('cancelled')`);
    await window.loadURL(url);
    await openWatchLater();
    await shows(`${downloadRow}?.innerText.includes('cancelled')`);
    await openVideoLibrary();
    const linkCount = fixture.torBoxLinks.length;
    await click('.web-stream-library [aria-label="Play Fresh Movie"]');
    await shows(`document.querySelector('video[aria-label="Fresh Movie"]')?.readyState >= 2 && document.querySelector("video").currentSrc.startsWith("blob:")`);
    assert.equal(fixture.torBoxLinks.length,linkCount);
    await click('[aria-label="Close video"]');
    console.log('Passed TorBox byte-range recovery, exact SHA-256 output, account-isolated clearing, legacy download backfill, and local playback after changing folders and cancelling a new copy.');
   }
   if (process.env.ORBIT_TEST_DOWNLOAD === '1' && !restartVideo) {
    await js(fakeDownloadPicker);
    assert.equal(await js('window.showDirectoryPicker.toString().includes("Fixture Downloads")'),true);
    await clickText('.stream-source-buttons button','TorBox videos');
    await shows(`Boolean(document.querySelector('section[aria-label="TorBox downloads"] button'))`);
    await clickText('section[aria-label="TorBox downloads"] button','Choose download folder');
    await shows(`document.querySelector('section[aria-label="TorBox downloads"]')?.innerText.includes("Fixture Downloads")`);
    await shows(`Boolean(document.querySelector('[aria-label="Save Fixture TorBox Feature.webm to folder"]'))`);
    await click('[aria-label="Save Fixture TorBox Feature.webm to folder"]');
    await shows(`document.querySelector('section[aria-label="TorBox downloads"] ul li')?.innerText.includes("saved")`);
    assert.deepEqual(await js('[...window.orbitFixtureDownloads.values()].map(file => file.size)'),[video.byteLength]);
    assert.equal(fixture.torBoxLinks.length,3);
    await js(`document.querySelector('section[aria-label="TorBox downloads"]').scrollIntoView({block:"center",behavior:"instant"})`);
    await screenshot('torbox-download');
    console.log('Passed browser TorBox download to a selected fixture folder and exact byte count.');
    if (process.env.ORBIT_TEST_LOCAL_COPY === '1') {
     await click('[aria-label="Close TorBox videos"]');
     await openVideoLibrary();
     await click('.web-stream-library [aria-label="Play Fresh Movie"]');
     await shows(`(() => {
      const video = document.querySelector('video[aria-label="Fresh Movie"]');
      return video?.readyState >= 2 && video.currentSrc.startsWith('blob:');
     })()`);
     assert.equal(fixture.torBoxLinks.length,3);
     await click('[aria-label="Close video"]');
     console.log('Passed account playback from verified saved TorBox copy without resolving a remote URL.');
    }
   }
  }
  if (process.env.ORBIT_TEST_TORBOX === '1') {
   await window.loadURL(url);
   await shows('document.querySelector(".stream-feature-actions")?.innerText.includes("More info")');
   await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
   for (const media of [autoMovie,autoSeries]) {
    await click('[aria-label="Search titles"]');
    await input('script fixture');
    await shows(`[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes(${JSON.stringify(media.title)}))`);
    await js(`[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes(${JSON.stringify(media.title)})).click()`);
    await shows('document.querySelector("dialog[open] .stream-primary")?.textContent.trim() === "Play"');
    await screenshot('title-play-' + media.type + '-390');
    const links = fixture.torBoxLinks.length;
    const lists = fixture.torBoxLists.length;
    const discoveryRequests = fixture.orionLookups.length;
    await click('dialog[open] .stream-primary');
    await shows('document.querySelector("dialog[open] .stream-source-search-status[data-loading=true] [role=status]")?.textContent.trim() === "Searching TorBox…"');
    assert.equal(await js('Boolean(document.querySelector(".orbit-torbox"))'),false);
    await screenshot('title-torbox-loading-' + media.type + '-390');
    await shows('document.querySelector("video")?.readyState >= 2');
    await shows('!document.querySelector("dialog[open]") && !document.querySelector(".stream-source-search-status")');
    assert.ok((await js('document.querySelector("video").getAttribute("aria-label")')).startsWith(media.title));
    assert.equal(fixture.torBoxLinks.length,links+1);
    assert.equal(fixture.torBoxLists.length,lists);
    assert.equal(fixture.orionLookups.length,discoveryRequests);
    assert.deepEqual(fixture.torBoxLookups.at(-1),{title:media.title,year:media.year,
     ...(media.type === 'tv' ? {season:1,episode:1} : {})});
    assert.equal(fixture.savedSources.at(-1).catalogKey,media.type === 'tv' ? 'tmdb:tv:402:1:1' : 'tmdb:movie:401');
    if (media.type === 'movie') {
     assert.equal(fixture.savedSources.at(-1).torbox.kind,'usenet');
     assert.ok(providerRequests.some(request => request.type === 'torbox-hls' && request.filename.endsWith('.m3u8')));
     assert.ok(providerRequests.some(request => request.type === 'torbox-hls' && request.filename.endsWith('.ts')));
    }
    await screenshot('title-playing-' + media.type + '-390');
    if (media.type === 'tv') {
     await click('.orbit-video-episode-toggle');
     await shows('document.querySelector(".orbit-video-episodes [aria-current=true]")?.innerText.includes("Opening chapter") && !!document.querySelector(".orbit-video-season-chips button:nth-child(2)")');
     await shows('document.querySelector(".orbit-video-episode-art img")?.naturalWidth > 0');
     await screenshot('in-player-episode-catalogue-390');
     await js(`{
      window.orbitEpisodeBeforeLookup = document.querySelector("video");
      document.querySelector(".orbit-video-season-chips button:nth-child(2)").click();
     }`);
     await shows('document.querySelector(".orbit-video-episodes .orbit-video-episode-play")?.innerText.includes("New season")');
     await click('.orbit-video-episodes .orbit-video-episode-play');
     await shows(`document.querySelector(".orbit-video-episode-message")?.innerText.includes("No matching file") &&
      document.querySelector("video") === window.orbitEpisodeBeforeLookup`);
     await click('.orbit-video-season-chips button:first-child');
     await shows(`[...document.querySelectorAll(".orbit-video-episodes .orbit-video-episode-play")].some(button => button.innerText.includes("Second chapter"))`);
     await js(`[...document.querySelectorAll(".orbit-video-episodes .orbit-video-episode-play")].find(button => button.innerText.includes("Second chapter")).click()`);
     await shows('document.querySelector("video")?.getAttribute("aria-label")?.includes("S1 E2 · Second chapter") && !document.querySelector(".orbit-video-episodes")');
     assert.deepEqual(fixture.torBoxLookups.at(-1),{title:media.title,year:media.year,season:1,episode:2});
     assert.equal(fixture.savedSources.at(-1).catalogKey,'tmdb:tv:402:1:2');
    }
    await click('[aria-label="Close video"]');
    await click('[aria-label="Home"]');
   }
   console.log('Passed automatic movie and series Play and matched an unsaved catalogue episode from the player drawer.');
   await openWatchLater();
   await js(`[...document.querySelectorAll('.stream-source-buttons button')].find(button => button.innerText.includes('TorBox videos')).click()`);
   await shows('!!document.querySelector(\'[aria-label="Play Direct TorBox Recovery.mp4"]\')');
   const linkCount = fixture.torBoxLinks.length;
   const startCount = fixture.starts.length;
   await click('[aria-label="Play Direct TorBox Recovery.mp4"]');
   await shows(`document.querySelector('.orbit-torbox-row:has([aria-label="Play Direct TorBox Recovery.mp4"]) [role=status]')?.innerText.includes('Opening video')`);
   await shows('document.querySelector(\'video[aria-label="Direct TorBox Recovery.mp4"]\')?.readyState >= 2');
   await shows('document.querySelector(".orbit-video-saved-notice")?.innerText.includes("Playing without saving progress")');
   assert.equal(fixture.starts.length,startCount);
   assert.equal(fixture.torBoxLinks.length,linkCount+2);
   assert.ok(fixture.torBoxLinks.at(-1).url.includes('/stream?'));
   await screenshot('torbox-direct-file-recovery-390');
   await click('[aria-label="Close video"]');
   console.log('Passed file playback from Watch Later, switching a failed raw link to HLS even when the saved library is full.');
   await js(`[...document.querySelectorAll('.stream-source-buttons button')].find(button => button.innerText.includes('TorBox videos')).click()`);
   await shows('!!document.querySelector(".orbit-torbox-sections")');
   await js(`[...document.querySelectorAll('.orbit-torbox-sections button')].find(button => button.textContent === 'Web downloads').click()`);
   await shows('document.querySelector(".orbit-torbox-sections button[aria-pressed=true]")?.innerText === "Web downloads"');
   await js(`[...document.querySelectorAll('.orbit-torbox-sections button')].find(button => button.textContent === 'Torrents').click()`);
   await shows('document.querySelector(".orbit-torbox-sections button[aria-pressed=true]")?.innerText === "Torrents"');
   const priorHostedSearches = fixture.torBoxFileQueries.length;
   await inputTorBoxSearch('home recording');
   await shows('!!document.querySelector(\'[aria-label="Play Home Recording.webm"]\')');
   await shows('document.querySelector(".orbit-torbox-result-kind")?.textContent === "Web downloads"');
   await shows('document.querySelector(".orbit-torbox")?.innerText.includes("Your computer is unavailable. Showing TorBox API results.")');
   assert.deepEqual(fixture.computerSearchActions.at(-1),{action:'start',query:'home recording'});
   assert.deepEqual(fixture.torBoxFileQueries.slice(priorHostedSearches),['home recording']);
   await screenshot('torbox-web-download-search-390');
   await click('[aria-label="Play Home Recording.webm"]');
   await shows('document.querySelector(\'video[aria-label="Home Recording.webm"]\')?.readyState >= 2');
   assert.deepEqual(fixture.savedSources.at(-1).torbox,{torrentId:61,fileId:2,kind:'webdl'});
   await click('[aria-label="Close video"]');
   console.log('Passed hosted TorBox file search and playback when the paired computer is offline.');
   fixture.setComputerOnline(true);
   fixture.setComputerDirect(true);
   await js(`[...document.querySelectorAll('.stream-source-buttons button')].find(button => button.innerText.includes('TorBox videos')).click()`);
   await shows('document.querySelector(".orbit-torbox-sections button[aria-pressed=true]")?.innerText === "Torrents"');
   const hostedSearches = fixture.torBoxFileQueries.length;
   const hostedLinks = fixture.torBoxLinks.length;
   const computerSearchStart = fixture.computerSearchActions.length;
   await inputTorBoxSearch('obsolete recording');
   await eventually('pending PC search was sent',() => fixture.computerSearchActions.slice(computerSearchStart).some(action =>
    action.action === 'start' && action.query === 'obsolete recording'));
   await shows('document.querySelector(".orbit-torbox")?.innerText.includes("Searching TorBox on your computer…")');
   await inputTorBoxSearch('home recording');
   await shows('!!document.querySelector(\'[aria-label="Play Home Recording From PC.webm"]\')');
   await shows('document.querySelector(".orbit-torbox")?.innerText.includes("Results from your paired computer.")');
   await shows('document.querySelector(".orbit-torbox-result-kind")?.textContent === "Web downloads"');
   await eventually('superseded PC search was cancelled',() => fixture.computerSearchActions.slice(computerSearchStart).some(action =>
    action.action === 'cancel' && typeof action.id === 'string'));
   assert.deepEqual(fixture.computerSearchActions.filter(action => action.action === 'start').at(-1),{action:'start',query:'home recording'});
   assert.equal(fixture.torBoxFileQueries.length,hostedSearches);
   await screenshot('torbox-pc-search-390');
   await click('[aria-label="Play Home Recording From PC.webm"]');
   await shows('document.querySelector(\'video[aria-label="Home Recording From PC.webm"]\')?.readyState >= 2');
   const reference = {torrentId:pcWebVideo.torrentId,fileId:pcWebVideo.fileId,kind:pcWebVideo.kind};
   assert.deepEqual(fixture.computerActions.filter(action => action.action === 'start-local').at(-1),{action:'start-local',reference});
   assert.deepEqual(fixture.savedSources.at(-1).torbox,reference);
   assert.equal(fixture.torBoxLinks.length,hostedLinks);
   const pcPlayer = 'document.querySelector(\'video[aria-label="Home Recording From PC.webm"]\')';
   const nearPosition = (position,tolerance=.15) => `Math.abs(${pcPlayer}?.currentTime - ${position}) <= ${tolerance}`;
   const seekWait = 'document.querySelector(".orbit-video-seek-wait")';
   const seekSlider = '[aria-label="Seek video"]';
   async function assertPcSeek(position,tolerance,attempts) {
    try {
     await shows(nearPosition(position,tolerance),attempts);
    } catch (error) {
     const state = await js(`(() => {
      const player = ${pcPlayer};
      const bounds = range => Array.from({length:range.length},(_,index) => [range.start(index),range.end(index)]);
      return player && {position:player.currentTime,duration:String(player.duration),nativeHls:player.canPlayType('application/vnd.apple.mpegurl'),
       buffered:bounds(player.buffered),seekable:bounds(player.seekable),waiting:${seekWait}?.innerText};
     })()`);
     throw Error('PC seek to '+position+' did not settle. '+JSON.stringify(state),{cause:error});
    }
   }
   await shows(`${pcPlayer} && !${pcPlayer}.paused`);
   await click('.orbit-video-transport [aria-label="Pause"]');
   await click('[aria-label="Rewind 10 seconds"]');
   await shows(nearPosition(0));
   await shows('document.querySelector(".orbit-video-skip")?.textContent.trim() === "Skip intro"');
   await screenshot('computer-skip-intro-390');
   await click('.orbit-video-skip');
   await assertPcSeek(2.2);
   await shows('!document.querySelector(".orbit-video-skip")');
   await dragTimeline(3.5);
   await shows(nearPosition(3.5,.25));
   await shows('document.querySelector(".orbit-video-skip")?.textContent.trim() === "Skip recap"');
   await click('.orbit-video-skip');
   await assertPcSeek(4.5);
   await dragTimeline(19.45,async () => {
    await shows(`Number(document.querySelector(${JSON.stringify(seekSlider)}).value) >= 19`);
    assert.equal(await js(nearPosition(4.5)),true,'A drag previews before changing playback');
    assert.equal(await js(`Boolean(${seekWait})`),false,'A seek request waits for the drag to finish');
    await shows('document.querySelector(".orbit-video-seek-preview")?.textContent.includes("0:19")');
    await screenshot('computer-seek-drag-390');
   });
   await shows(`${seekWait}?.innerText.includes("Waiting for your computer to prepare 0:19") && ${seekWait}?.innerText.includes("Available through 0:08")`);
   assert.equal(await js(nearPosition(4.5)),true,'The PC player keeps the current position while its target is unavailable');
   await screenshot('computer-seek-waiting-390');
   await click('.orbit-video-seek-wait button');
   await shows(`!${seekWait}`);
   assert.equal(await js(nearPosition(4.5)),true,'Cancelled seek keeps the current position');
   await dragTimeline(19.45);
   await shows(`Boolean(${seekWait})`);
   fixture.prepareSkipFixture();
   await assertPcSeek(19.45,.25,220);
   await shows(`!${seekWait}`);
   await shows('document.querySelector(".orbit-video-skip")?.textContent.trim() === "Skip credits"');
   await click('.orbit-video-skip');
   await shows(nearPosition(22));
   await click('[aria-label="Rewind 10 seconds"]');
   await shows(nearPosition(12));
   await shows('!document.querySelector(".orbit-video-skip")');
   await click('[aria-label="Forward 10 seconds"]');
   await shows(nearPosition(22));
   if (longComputerBuffer) {
    const actualBuffer = `(() => {
     const player = ${pcPlayer};
     const {buffered,currentTime} = player;
     for (let index=0;index<buffered.length;index++) {
      if (buffered.start(index) <= currentTime && buffered.end(index) >= currentTime) return buffered.end(index)-currentTime;
     }
     return 0;
    })()`;
    await shows(`${actualBuffer} >= 175`,240);
    const bufferedAhead = await js(actualBuffer);
    assert.ok(bufferedAhead <= 184,'Browser read-ahead stays near the configured three-minute target');
    const bufferStatus = 'document.querySelector(".orbit-video-buffer-status")';
    await shows(`${bufferStatus}?.textContent.includes("Prepared through 3:30")`);
    await shows(`/^Buffered ahead (?:2:5[0-9]|3:0[0-4])$/.test(${bufferStatus}.querySelector('span').textContent)`);
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:320,height:720,deviceScaleFactor:1,mobile:false});
    await shows(`${bufferStatus}.getBoundingClientRect().right <= innerWidth && document.querySelector('.orbit-video-bottom').getBoundingClientRect().bottom <= innerHeight`);
    await screenshot('computer-three-minute-buffer-320');
    await debug.sendCommand('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    console.log('Measured '+bufferedAhead.toFixed(1)+' seconds buffered ahead on a 210-second paired-PC HLS fixture.');
   }
   console.log('Passed intro, recap and credits markers, released slider seeks, and 10-second jumps on real PC HLS.');
   await click('[aria-label="Close video"]');
   console.log('Passed PC TorBox search, cancellation, and exact-file relay playback without website TorBox search or links.');
   fixture.setComputerWaitState('queued');
   const lookupsBeforeOwned = fixture.orionLookups.length;
   const torBoxLookupsBeforeOrion = fixture.torBoxLookups.length;
   const pcStartsBeforeOrion = fixture.computerActions.length;
   await click('[aria-label="Home"]');
   await click('[aria-label="Search titles"]');
   await input('orion fixture');
   await shows('[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes("Orion Fixture Feature"))');
   await js('[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes("Orion Fixture Feature")).click()');
   await shows('document.querySelector("dialog[open] .stream-primary")?.textContent.includes("Play")');
   const orionFeedback = 'dialog[open][aria-label="Orion Fixture Feature"] .stream-source-search-status[data-loading=true]';
   const searchStatus = JSON.stringify(orionFeedback+' [role=status]');
   const showStage = label => shows(`document.querySelector(${searchStatus})?.textContent.trim() === ${JSON.stringify(label)}`);
   const webFallbackButton = `[...document.querySelectorAll(${JSON.stringify(orionFeedback+' button')})].find(button => button.textContent.trim() === "Try web sources")`;
   const releaseComputer = fixture.holdOrionTitleLookup('computer');
   const releaseTorBox = fixture.holdOrionTitleLookup('torbox');
   const releaseOrionoid = fixture.holdOrionTitleLookup('orionoid');
   await click('dialog[open] .stream-primary');
   await showStage('Connecting to computer…');
   await eventually('The title starts with a paired computer request',() => fixture.computerActions.slice(pcStartsBeforeOrion).some(action =>
    action.action === 'start-local' && action.lookup?.title === orionMovie.title));
   assert.equal(fixture.torBoxLookups.length,torBoxLookupsBeforeOrion);
   assert.equal(fixture.orionLookups.length,lookupsBeforeOwned);
   assert.equal(await js(`Boolean(${webFallbackButton})`),false);
   await screenshot('title-connecting-computer-390');
   fixture.setComputerOnline(false);
   releaseComputer();
   await showStage('Waiting for your computer to reconnect…');
   assert.equal(fixture.torBoxLookups.length,torBoxLookupsBeforeOrion);
   assert.equal(fixture.orionLookups.length,lookupsBeforeOwned);
   await shows(`Boolean(${webFallbackButton})`);
   await screenshot('title-reconnect-web-option-390');
   await js(`(${webFallbackButton}).click()`);
   await showStage('Searching TorBox…');
   await eventually('The web fallback cancels the disconnected computer job',() => fixture.computerActions.slice(pcStartsBeforeOrion).some(action =>
    action.action === 'cancel' && action.id === computerJob));
   fixture.setComputerWaitState(null);
   await eventually('The selected web fallback starts with TorBox',() => fixture.torBoxLookups.length === torBoxLookupsBeforeOrion+1);
   assert.equal(fixture.orionLookups.length,lookupsBeforeOwned);
   await screenshot('title-searching-torbox-390');
   releaseTorBox();
   await showStage('Searching Orionoid…');
   await eventually('Orionoid is called after TorBox returns no match',() => fixture.orionLookups.length === lookupsBeforeOwned+1);
   assert.equal(await js('Boolean(document.querySelector("video"))'),false);
   assert.equal(fixture.orionSaves.length,0);
   await screenshot('title-searching-orionoid-390');
   releaseOrionoid();
   await shows('document.querySelector("dialog[open] .stream-orion-save select")?.selectedOptions[0]?.textContent.includes("1080p")');
   assert.equal(fixture.orionSaves.length,0);
   assert.equal(fixture.orionLookups.length,lookupsBeforeOwned+1);
   assert.equal(fixture.torBoxLookups.at(-1).title,orionMovie.title);
   assert.equal(fixture.orionLookups.at(-1).catalogKey,'tmdb:movie:405');
   assert.equal(await js('Boolean(document.querySelector(".stream-orion-save input[type=checkbox]"))'),false);
   assert.equal(await js('document.querySelector(".stream-orion-save button[type=submit]").disabled'),false);
   await shows('document.querySelector(".stream-orion-save").getBoundingClientRect().right <= innerWidth');
   await screenshot('orion-manual-save-offer-390');
   await click('.stream-orion-save button[type=submit]');
   await eventually('Manual Orion Save checks TorBox for playback',() => fixture.orionChecks.some(check => check.id === orionVideo.torrentId));
   await shows('document.querySelector(\'[aria-label="Orion Fixture Feature"]\')?.readyState >= 2');
   assert.deepEqual(fixture.orionSaves,[{action:'save-orion',offer:orionOffer.id,authorized:true}]);
   assert.deepEqual(fixture.savedSources.at(-1),{title:orionMovie.title,torbox:{torrentId:81,fileId:4},catalogKey:'tmdb:movie:405'});
   await click('[aria-label="Close video"]');
   console.log('Passed ordered computer, TorBox and Orionoid title search status, followed by manual Save and playback.');
   fixture.setComputerOnline(true);
   fixture.setComputerDirect(true);
   const providerLookups = {torbox:fixture.torBoxLookups.length,orion:fixture.orionLookups.length};
   const savesBeforePC = fixture.orionSaves.length;
   await click('[aria-label="Home"]');
   await click('[aria-label="Search titles"]');
   await input('pc offer');
   await shows('[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes("PC Offer Feature"))');
   await js('[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes("PC Offer Feature")).click()');
   await shows('document.querySelector("dialog[open] .stream-primary")?.textContent.includes("Play")');
   await click('dialog[open] .stream-primary');
   await shows('document.querySelector(\'dialog[open] [aria-label="Source found by your computer"]\')?.selectedOptions[0]?.textContent.includes("PC.Offer.Feature.2024.1080p.mkv")');
   assert.deepEqual(fixture.computerActions.filter(action => action.action === 'start-local').at(-1),{
    action:'start-local',lookup:{title:pcOfferMovie.title,year:pcOfferMovie.year},catalogKey:'tmdb:movie:410',
   });
   const pcSaveButton = 'dialog[open] .stream-orion-save button[type=submit]';
   assert.equal(await js('Boolean(document.querySelector(".stream-orion-save input[type=checkbox]"))'),false);
   assert.equal(await js(`document.querySelector(${JSON.stringify(pcSaveButton)}).disabled`),false);
   assert.equal(fixture.orionSaves.length,savesBeforePC,'The PC match alone cannot save to TorBox');
   assert.equal(fixture.torBoxLookups.length,providerLookups.torbox);
   assert.equal(fixture.orionLookups.length,providerLookups.orion);
   await screenshot('computer-manual-save-offer-390');
   await click(pcSaveButton);
   await eventually('Manual computer Save checks TorBox for playback',() => fixture.orionChecks.some(check => check.id === pcOfferVideo.torrentId));
   await shows('document.querySelector(\'video[aria-label="PC Offer Feature"]\')?.readyState >= 2');
   assert.deepEqual(fixture.orionSaves.slice(savesBeforePC),[{action:'save-orion',offer:pcOffer.id,authorized:true}]);
   assert.deepEqual(fixture.savedSources.at(-1),{title:pcOfferMovie.title,torbox:{torrentId:pcOfferVideo.torrentId,fileId:pcOfferVideo.fileId},catalogKey:'tmdb:movie:410'});
   await click('[aria-label="Close video"]');
   await shows('!document.querySelector("dialog[open]")');
   console.log('Passed manual one-click Save and playback for a computer-found source without a checkbox or provider fallback.');

   const pcStartsBeforeOwned = fixture.computerActions.filter(action => action.action === 'start-local').length;
   await click('[aria-label="Home"]');
   await click('[aria-label="Search titles"]');
   await input('owned fixture');
   await shows('[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes("Owned Fixture Feature"))');
   await js('[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes("Owned Fixture Feature")).click()');
   await shows('document.querySelector("dialog[open] .stream-primary")?.textContent.includes("Play")');
   await click('dialog[open] .stream-primary');
   await shows('document.querySelector(\'video[aria-label="Owned Fixture Feature"]\')?.readyState >= 2');
   assert.equal(await js('new URL(document.querySelector("video").currentSrc).pathname'),'/api/media/'+ownedVideo.id);
   assert.deepEqual(fixture.personalLookups.at(-1),{title:ownedMovie.title,year:ownedMovie.year});
   assert.deepEqual(fixture.savedSources.at(-1),{title:ownedMovie.title,personalId:ownedVideo.id,catalogKey:'tmdb:movie:411'});
   assert.equal(fixture.computerActions.filter(action => action.action === 'start-local').length,pcStartsBeforeOwned);
   assert.equal(fixture.torBoxLookups.length,providerLookups.torbox);
   assert.equal(fixture.orionLookups.length,providerLookups.orion);
   await click('[aria-label="Close video"]');
   console.log('Passed playback of matching owned personal storage video before requesting computer or provider sources.');

   fixture.setAutoSaveSources(true);
   const requestsBeforeOwner = fixture.providerSettingsRequests();
   await window.loadURL(url);
   await eventually('Owner automatic Save preference loaded',() => fixture.providerSettingsRequests() > requestsBeforeOwner);
   for (const entry of [
    {movie:autoPcMovie,query:'automatic computer',offer:autoPcOffer,video:autoPcVideo,lookupCount:0,checksOffer:true},
    {movie:autoOrionMovie,query:'automatic orion',offer:autoOrionOffer,video:autoOrionVideo,lookupCount:1},
   ]) {
    fixture.setAutoSaveReady(false);
    const savesBeforeAuto = fixture.orionSaves.length;
    const checksBeforeAuto = fixture.orionChecks.length;
    const torBoxBeforeAuto = fixture.torBoxLookups.length;
    const orionBeforeAuto = fixture.orionLookups.length;
    const name = JSON.stringify(entry.movie.title);
    const videoSelector = JSON.stringify('video[aria-label="'+entry.movie.title+'"]');
    await click('[aria-label="Home"]');
    await click('[aria-label="Search titles"]');
    await input(entry.query);
    await shows(`[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes(${name}))`);
    await js(`[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes(${name})).click()`);
    await shows('document.querySelector("dialog[open] .stream-primary")?.textContent.includes("Play")');
    await click('dialog[open] .stream-primary');
    await eventually('Owner Play starts checking the automatic TorBox job',() =>
     fixture.orionChecks.slice(checksBeforeAuto).some(check => check.id === entry.video.torrentId));
    const {body:check} = fixture.orionChecks[checksBeforeAuto];
    assert.deepEqual(entry.checksOffer ? {offer:check.offer} : {job:check.job}, entry.checksOffer
     ? {offer:entry.offer.id} : {job:{id:entry.video.torrentId,kind:'torrent'}});
    await shows('document.querySelector("dialog[open] .stream-orion-save [role=status]")?.innerText.includes("TorBox is preparing your video")');
    const oneAutomaticSave = [{action:'save-orion',offer:entry.offer.id,automatic:true}];
    assert.deepEqual(fixture.orionSaves.slice(savesBeforeAuto),oneAutomaticSave);
    assert.equal(await js(`Boolean(document.querySelector(${videoSelector}))`),false);
    assert.equal(await js('Boolean(document.querySelector("dialog[open] .stream-orion-save input[type=checkbox]"))'),false);
    await shows(`(() => {
     const play = document.querySelector('dialog[open] .stream-primary');
     return play?.disabled || play?.getAttribute('aria-disabled') === 'true';
    })()`);
    assert.equal(await js('[...document.querySelectorAll("dialog[open] button")].some(button => button.textContent.trim() === "Try again")'),false);
    await click('dialog[open] .stream-primary');
    await shows('document.querySelector("dialog[open] .stream-orion-save [role=status]")?.innerText.includes("TorBox is preparing your video")');
    assert.deepEqual(fixture.orionSaves.slice(savesBeforeAuto),oneAutomaticSave,'Repeated Play does not save again');
    await js('[...document.querySelectorAll("dialog[open] button")].find(button => button.textContent.trim() === "Add to watchlist").click()');
    await shows('document.querySelector("dialog[open]")?.textContent.includes("Remove from watchlist")');
    assert.deepEqual(fixture.orionSaves.slice(savesBeforeAuto),oneAutomaticSave,'Rerender does not save again');
    await screenshot('owner-auto-saving-'+entry.movie.id+'-390');
    fixture.setAutoSaveReady(true);
    await shows(`document.querySelector(${videoSelector})?.readyState >= 2`);
    assert.deepEqual(fixture.orionSaves.slice(savesBeforeAuto),oneAutomaticSave);
    assert.deepEqual(fixture.savedSources.at(-1),{title:entry.movie.title,
     torbox:{torrentId:entry.video.torrentId,fileId:entry.video.fileId},catalogKey:'tmdb:movie:'+entry.movie.id});
    assert.equal(fixture.torBoxLookups.length,torBoxBeforeAuto+entry.lookupCount);
    assert.equal(fixture.orionLookups.length,orionBeforeAuto+entry.lookupCount);
    await click('[aria-label="Close video"]');
    await shows('!document.querySelector("video")');
   }
   console.log('Passed owner Play automatically saving one verified PC or Orion offer, then waiting and playing through a title rerender.');
   fixture.setAutoSaveSources(false);
   fixture.setComputerOnline(false);
   fixture.setComputerDirect(false);
   const requestsBeforeNonOwner = fixture.providerSettingsRequests();
   await window.loadURL(url);
   await eventually('Restored non-owner provider settings loaded',() => fixture.providerSettingsRequests() > requestsBeforeNonOwner);

   const priorOrionSearches = fixture.orionLookups.length;
   await click('[aria-label="Home"]');
   await click('[aria-label="Search titles"]');
   await input('computer fixture');
   await shows('[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes("Computer Fixture Feature"))');
   await js('[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes("Computer Fixture Feature")).click()');
   await shows('document.querySelector("dialog[open] .stream-primary")?.textContent.includes("Play")');
   await click('dialog[open] .stream-primary');
   await shows('document.querySelector("dialog[open] .stream-source-search-status a")?.textContent.includes("Connect your computer")');
   assert.equal(fixture.orionLookups.length,priorOrionSearches);
   fixture.setComputerOnline(true);
   await js('[...document.querySelectorAll("dialog[open] .stream-source-actions button")].find(button => button.innerText === "Try again").click()');
   await shows('document.querySelector("dialog[open] .stream-source-search-status")?.textContent.includes("Preparing this video on your computer")');
   await screenshot('computer-preparing-390');
   await shows('document.querySelector(\'[aria-label="Computer Fixture Feature"]\')?.readyState >= 2');
   assert.equal(await js('Boolean(document.querySelector(".orbit-video-skip"))'),false,'Videos without markers have no skip button');
   await click('[aria-label="Playback settings"]');
   await shows('document.querySelector(".orbit-browser-video")?.textContent.includes("Your computer")');
   assert.ok(fixture.computerSegments.includes('index.m3u8') && fixture.computerSegments.includes('0.ts'));
   assert.deepEqual(fixture.computerActions.filter(action => action.action === 'start').at(-1),{
    action:'start',reference:{torrentId:computerVideo.torrentId,fileId:computerVideo.fileId},
   });
   assert.deepEqual(fixture.savedSources.at(-1),{title:computerMovie.title,torbox:{torrentId:82,fileId:14},catalogKey:'tmdb:movie:407'});
   assert.equal(await js('Number(document.querySelector(\'[aria-label="Seek video"]\').max)'),24);
   await screenshot('computer-playback-390');
   await click('[aria-label="Close playback settings"]');
   await click('[aria-label="Close video"]');
   await eventually('computer stream cancellation',() => fixture.computerActions.some(action => action.action === 'cancel' && action.id === computerJob));
   console.log('Passed offline computer setup, paired playback of a source blocked by provider conversion, and job cleanup.');
   fixture.setComputerDirect(true);
   const asOf = {torbox:fixture.torBoxLookups.length,signedLinks:fixture.torBoxLinks.length,orion:fixture.orionLookups.length};
   const pcMovieDetails = 'dialog[open][aria-label="Linux Origin Feature"]';
   for (const isSaved of [false,true]) {
    if (isSaved) {
     await click('[aria-label="Home"]');
     await click('[aria-label="Search titles"]');
     await input('linux origin');
     await shows('[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes("Linux Origin Feature"))');
     await js('[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes("Linux Origin Feature")).click()');
     await shows(`Boolean(document.querySelector(${JSON.stringify(pcMovieDetails+' .stream-primary')}))`);
     await click(pcMovieDetails+' .stream-primary');
    } else {
     fixture.setFeaturedMovie({...pcOriginMovie,poster:movie.poster,backdrop:movie.backdrop});
     fixture.setComputerWaitState('queued');
     fixture.failNextComputerStatus();
     const previousStatusReads = fixture.computerStatusReads();
     const movieStatus = JSON.stringify(pcMovieDetails+' .stream-source-search-status[data-loading=true]');
     await window.loadURL(url);
     await shows('document.querySelector(".stream-feature-copy h2")?.textContent === "Linux Origin Feature" && Boolean(document.querySelector(".stream-feature-actions .stream-primary"))');
     await click('.stream-feature-actions .stream-primary');
     await shows(`document.querySelector(${movieStatus} + " [role=status]")?.textContent.trim() === "Connecting to computer…"`);
     await eventually('a queued PC job survived an intermittent status failure',() => fixture.computerStatusReads() >= previousStatusReads+2);
     const mobileStatusFits = `(() => {
      const bounds = document.querySelector(${movieStatus})?.getBoundingClientRect();
      return Boolean(bounds && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight);
     })()`;
     await shows(mobileStatusFits);
     await screenshot('computer-queued-on-title-390');
     const initialStarts = fixture.computerActions.filter(action => action.action === 'start-local').length;
     fixture.setComputerOnline(false);
     await shows(`document.querySelector(${movieStatus})?.innerText.includes("Waiting for your computer to reconnect")`);
     assert.equal(await js(mobileStatusFits),true,'The reconnect status fits on the phone viewport');
     assert.equal(await js('Boolean(document.querySelector("video"))'),false);
     assert.equal(fixture.torBoxLookups.length,asOf.torbox);
     assert.equal(fixture.orionLookups.length,asOf.orion);
     await screenshot('computer-reconnecting-on-title-390');
     fixture.setComputerOnline(true);
     await shows(`document.querySelector(${movieStatus} + " [role=status]")?.textContent.trim() === "Connecting to computer…"`);
     await wait(15_000);
     fixture.setComputerWaitState('searching');
     await shows(`document.querySelector(${movieStatus} + " [role=status]")?.textContent.trim() === "Searching TorBox…"`);
     assert.equal(fixture.orionLookups.length,asOf.orion,'A claimed computer job is still searching TorBox');
     await screenshot('computer-searching-torbox-on-title-390');
     fixture.setComputerWaitState('processing');
     await shows(`document.querySelector(${movieStatus})?.innerText.includes("Preparing this video on your computer")`);
     await wait(15_000);
     assert.equal(await js(`document.querySelector(${movieStatus} + " [role=status]")?.textContent.trim() === "Preparing this video on your computer…"`),true,
      'The featured movie opens and stays on details during a 30-second PC wait');
     assert.equal(await js(mobileStatusFits),true,'The PC wait status fits on the phone viewport');
     assert.equal(await js('Boolean(document.querySelector("video"))'),false,'The player opens only when the PC stream is ready');
     assert.equal(fixture.torBoxLookups.length,asOf.torbox);
     assert.equal(fixture.torBoxLinks.length,asOf.signedLinks);
     assert.equal(fixture.orionLookups.length,asOf.orion);
     assert.equal(fixture.computerActions.filter(action => action.action === 'start-local').length,initialStarts,
      'The title keeps polling its original job through the reconnect');
     await screenshot('computer-waiting-on-title-390');
     const computerSegmentsBeforeReady = fixture.computerSegments.length;
     const readsBeforeReady = fixture.computerStatusReads();
     fixture.prepareComputerSegments(1);
     fixture.setComputerWaitState(null);
     await eventually('Orbit checks again after the computer reports only two published seconds',() => fixture.computerStatusReads() >= readsBeforeReady+2);
     await shows(`Boolean(document.querySelector(${movieStatus})) && !document.querySelector("video")`);
     assert.equal(fixture.computerSegments.length,computerSegmentsBeforeReady,'The player does not request HLS until enough video is published');
     await screenshot('computer-two-seconds-on-title-390');
     fixture.prepareComputerSegments(startupSegmentCount);
    }
    await shows('document.querySelector(\'[aria-label="Linux Origin Feature"]\')?.readyState >= 2');
    await shows(`!document.querySelector(${JSON.stringify(pcMovieDetails)})`);
    const start = fixture.computerActions.filter(action => action.action === 'start-local').at(-1);
    assert.deepEqual(start,isSaved ? {action:'start-local',reference:pcOriginVideo} :
     {action:'start-local',lookup:{title:pcOriginMovie.title,year:pcOriginMovie.year},catalogKey:'tmdb:movie:408'});
    await screenshot(isSaved ? 'computer-origin-resume-390' : 'computer-origin-title-390');
    await click('[aria-label="Close video"]');
   }
   assert.deepEqual(fixture.savedSources.at(-1),{title:pcOriginMovie.title,torbox:pcOriginVideo,catalogKey:'tmdb:movie:408'});
   assert.equal(fixture.torBoxLookups.length,asOf.torbox);
   assert.equal(fixture.torBoxLinks.length,asOf.signedLinks);
   assert.equal(fixture.orionLookups.length,asOf.orion);
   console.log('Passed 30-second PC reconnect, waiting for eight published seconds before playback, and saved replay without provider fallback.');

   await click('[aria-label="Home"]');
   await click('[aria-label="Search titles"]');
   await input('linux origin series');
   await shows('[...document.querySelectorAll(".stream-poster")].some(button => button.textContent.includes("Linux Origin Series"))');
   await js('[...document.querySelectorAll(".stream-poster")].find(button => button.textContent.includes("Linux Origin Series")).click()');
   const pcSeriesDetails = 'dialog[open][aria-label="Linux Origin Series"]';
   const seriesActionsStart = fixture.computerActions.length;
   const seriesSegmentsStart = fixture.computerSegments.length;
   const seriesStatusReads = fixture.computerStatusReads();
   fixture.setComputerWaitState('searching');
   await shows(`Boolean(document.querySelector(${JSON.stringify(pcSeriesDetails+' .stream-primary')}))`);
   await click(pcSeriesDetails+' .stream-primary');
   await eventually('series episode lookup was sent to the PC',() => fixture.computerActions.slice(seriesActionsStart).some(action =>
    action.action === 'start-local' && action.lookup?.title === pcOriginSeries.title && action.lookup.season === 1 && action.lookup.episode === 1));
   await eventually('series playback was queued before cancellation',() => fixture.computerStatusReads() > seriesStatusReads);
   const seriesStatus = pcSeriesDetails+' .stream-source-search-status[data-loading=true]';
   await shows(`document.querySelector(${JSON.stringify(seriesStatus+' [role=status]')})?.textContent.trim() === "Searching TorBox…"`);
   await click(seriesStatus+' button');
   await eventually('cancelled series playback job was dropped',() => fixture.computerActions.slice(seriesActionsStart).some(action =>
    action.action === 'cancel' && action.id === computerJob));
   fixture.setComputerWaitState(null);
   await shows(`Boolean(document.querySelector(${JSON.stringify(pcSeriesDetails)})) && !document.querySelector(${JSON.stringify(seriesStatus)})`);
   await wait(1250);
   assert.equal(await js('Boolean(document.querySelector("video"))'),false);
   assert.equal(fixture.computerSegments.length,seriesSegmentsStart);
   assert.equal(fixture.torBoxLookups.length,asOf.torbox);
   assert.equal(fixture.orionLookups.length,asOf.orion);
   console.log('Passed cancellation while waiting for an episode on series details, with no unintended autoplay or fallback.');


  }
 } finally {
  fixture?.server.closeAllConnections();
  fixture?.server.close();
  fs.rmSync(directory,{recursive:true,force:true});
 }
}
app.whenReady().then(run).then(() => app.exit(0),error => {console.error(error);app.exit(1);});
