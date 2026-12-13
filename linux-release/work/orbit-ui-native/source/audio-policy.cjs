const {execFile}=require('node:child_process');

const modes=['automatic','decoded','passthrough'];
const dolbyCodecs={
 ac3:{label:'Dolby Digital',bitstream:'ac3'},
 eac3:{label:'Dolby Digital Plus',bitstream:'eac3',profile:'Dolby Digital Plus + Dolby Atmos',atmos:'Dolby Atmos (Dolby Digital Plus / JOC)'},
 truehd:{label:'Dolby TrueHD',bitstream:'truehd',profile:'Dolby TrueHD + Dolby Atmos',atmos:'Dolby Atmos (Dolby TrueHD)'},
};

function trackFormat(track){
 if(!track)return {label:null,bitstream:null,atmos:false};
 const codec=typeof track.codec==='string'?track.codec.toLowerCase():'';
 const dolby=Object.hasOwn(dolbyCodecs,codec)?dolbyCodecs[codec]:null;
 if(!dolby)return {label:/^[a-z0-9_]{1,24}$/.test(codec)?codec.toUpperCase():null,bitstream:null,atmos:false};
 const atmos=!!dolby.profile&&track['codec-profile']?.toLowerCase()===dolby.profile.toLowerCase();
 return {label:atmos?dolby.atmos:dolby.label,bitstream:dolby.bitstream,atmos};
}

function language(value){
 if(typeof value!=='string'||!value.trim())return null;
 try{return new Intl.Locale(value.trim().replaceAll('_','-')).language||null;}catch{return null;}
}

function chooseAudio(tracks,prefs,manual,normalSpeed,supported){
 const current=tracks.find(track=>track.selected);
 const mayEncode=normalSpeed&&prefs.audioOutput!=='decoded';
 let chosen=current;
 if(current&&!manual){
  const requested=language(prefs.audioLanguage), currentLanguage=language(current.lang);
  const preferredLanguage=requested??currentLanguage;
  if(!current.commentary||requested){
   const matching=preferredLanguage&&tracks.filter(track=>!track.commentary&&language(track.lang)===preferredLanguage);
   const candidates=matching?.length?matching:[current];
   const described=!!(prefs.preferAudioDescription||current['visual-impaired']&&currentLanguage===preferredLanguage);
   const matchingDescription=candidates.filter(track=>!!track['visual-impaired']===described);
   const eligible=matchingDescription.length?matchingDescription:candidates;
   chosen=eligible.find(track=>track.id===current.id)??eligible[0];
   if(prefs.preferAtmos&&mayEncode&&!(trackFormat(chosen).atmos&&supported(chosen))){
    chosen=eligible.find(track=>trackFormat(track).atmos&&supported(track))??chosen;
   }
  }
 }
 const format=trackFormat(chosen);
 const requested=mayEncode&&format.bitstream&&(prefs.audioOutput==='passthrough'||prefs.preferAtmos&&format.atmos);
 return {track:chosen,bitstream:requested&&supported(chosen)?format.bitstream:''};
}

function requestedCarriage(track){
 const codec=trackFormat(track).bitstream;
 const rate=Number(track?.['demux-samplerate']);
 if(!codec||!Number.isInteger(rate)||rate<8000||rate>192000)return null;
 // mpv's S/PDIF muxer uses a 192 kHz carrier for both E-AC-3 and TrueHD.
 return {codec:codec.toUpperCase(),rate:codec==='ac3'?rate:192000};
}

function supportsAudio(route,track){
 const carriage=requestedCarriage(track);
 if(!route||!carriage||carriage.codec!=='AC3'&&route.transport!=='HDMI')return false;
 return route.formats.some(format=>{
  if(format.mediaSubtype!=='iec958')return false;
  const values=format.iec958Codec;
  const codecs=typeof values==='string'?[values]:Object.values(values??{});
  const rate=format.rate;
  const rateMatches=typeof rate==='number'?rate===carriage.rate:
   !!rate&&(Object.values(rate).includes(carriage.rate)||Number.isFinite(rate.min)&&Number.isFinite(rate.max)&&
    rate.min<=carriage.rate&&rate.max>=carriage.rate);
  return codecs.some(codec=>typeof codec==='string'&&codec.toUpperCase()===carriage.codec)&&rateMatches;
 });
}

function routedSink(graph,pid){
 if(!Array.isArray(graph)||!Number.isSafeInteger(pid))return null;
 const clients=new Set(graph.filter(item=>item.type==='PipeWire:Interface:Client'&&
  Number(item.info?.props?.['application.process.id'])===pid).map(item=>item.id));
 const streams=new Set(graph.filter(item=>item.type==='PipeWire:Interface:Node'&&
  item.info?.props?.['media.class']==='Stream/Output/Audio'&&
  (Number(item.info.props['application.process.id'])===pid||clients.has(Number(item.info.props['client.id']))))
  .map(item=>item.id));
 if(streams.size!==1)return null;
 const targets=new Set(graph.filter(item=>item.type==='PipeWire:Interface:Link'&&
  ['active','paused'].includes(item.info?.state)&&streams.has(item.info['output-node-id']))
  .map(item=>item.info['input-node-id']));
 if(targets.size!==1)return null;
 const sink=graph.find(item=>targets.has(item.id)&&item.type==='PipeWire:Interface:Node'&&
  item.info?.props?.['media.class']==='Audio/Sink');
 if(!sink)return null;
 const props=sink.info.props;
 const alsa=props['api.alsa.path']??'';
 const profile=props['device.profile.name']??'';
 const transport=/^hdmi(?:[:\-]|$)/i.test(alsa)||/^hdmi(?:[:\-]|$)/i.test(profile)?'HDMI':
  /^iec958(?:[:\-]|$)/i.test(alsa)||/^iec958(?:[:\-]|$)/i.test(profile)?'Digital audio':'System audio';
 return {transport,formats:transport==='System audio'?[]:sink.info.params?.EnumFormat??[]};
}

function readPipeWireRoute(pid){
 return new Promise(resolve=>execFile('pw-dump',[],{timeout:850,maxBuffer:2*1024*1024,encoding:'utf8'},(error,stdout)=>{
  if(error)return resolve(null);
  try{resolve(routedSink(JSON.parse(stdout),pid));}catch{resolve(null);}
 }));
}

function audioDetails(state,route,requestedBitstream,releaseClaimsAtmos){
 const selected=(state.tracks??[]).find(track=>track.type==='audio'&&track.selected);
 const source=trackFormat(selected), format=state.audioOutputParams?.format??'';
 const channels=state.audioOutputParams?.['channel-count'];
 const backend=state.audioBackend&&state.audioBackend!=='null'?state.audioBackend:null;
 const encoded=!!backend&&['spdif-ac3','spdif-eac3','spdif-truehd'].includes(format);
 let output='Pending';
 if(backend&&format){
  if(encoded)output='Encoded passthrough';
  else if(/^(u8|s16|s32|s64|float|double)p?$/.test(format)){
   output=channels===2?'Stereo':channels===1?'Mono':channels>=3&&channels<=32?channels+'-channel PCM':'Decoded PCM';
  }else output='Unknown format';
 }
 const notes=[];
 if(encoded)notes.push('Receiver controls volume and audio processing. Atmos rendering is not confirmed.');
 else if(selected&&(state.prefs.audioOutput==='passthrough'||state.prefs.preferAtmos&&source.atmos)){
  if(state.speed!==1)notes.push('Decoded audio while using playback speed.');
  else if(requestedBitstream)notes.push('Encoded audio requested. The observed output is still decoded.');
  else notes.push('This route has no confirmed compatible encoded path. Using decoded audio.');
 }
 if(releaseClaimsAtmos&&!source.atmos)notes.push('Release name claims Atmos. The selected stream does not verify it.');
 return {sourceAudio:source.label,output,backend,route:backend==='pipewire'?route?.transport??null:null,
  encoded,note:notes.join(' ')||null,requestedMode:state.prefs.audioOutput??'automatic',decoder:selected?.['decoder-desc']??null};
}

module.exports={modes,trackFormat,chooseAudio,supportsAudio,routedSink,readPipeWireRoute,audioDetails};
