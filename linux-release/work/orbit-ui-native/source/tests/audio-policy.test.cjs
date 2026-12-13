const test=require('node:test');
const assert=require('node:assert/strict');
const {trackFormat,chooseAudio,supportsAudio,routedSink,audioDetails}=require('../audio-policy.cjs');

const prefs={audioOutput:'automatic',preferAtmos:true};
const stereo={id:1,type:'audio',codec:'aac',lang:'eng',selected:true};
const ddp={id:2,type:'audio',codec:'eac3',lang:'en','demux-samplerate':48000};
const joc={...ddp,'codec-profile':'Dolby Digital Plus + Dolby Atmos'};
const truehd={...ddp,id:3,codec:'truehd','codec-profile':'Dolby TrueHD + Dolby Atmos'};
const ac3={...ddp,id:4,codec:'ac3'};
const codes=(...codecs)=>({mediaSubtype:'iec958',iec958Codec:Object.fromEntries(codecs.map((codec,index)=>['alt'+index,codec])),
 rate:{min:48000,max:192000}});
const hdmi={transport:'HDMI',formats:[codes('PCM','AC3','EAC3','TRUEHD')]};

test('verified profiles distinguish Atmos variants from ordinary Dolby codecs and claims',()=>{
 assert.equal(trackFormat(joc).atmos,true);
 assert.equal(trackFormat(joc).bitstream,'eac3');
 assert.equal(trackFormat(truehd).bitstream,'truehd');
 assert.equal(trackFormat(truehd).label,'Dolby Atmos (Dolby TrueHD)');
 assert.equal(trackFormat({...ddp,title:'Dolby Atmos'}).atmos,false);
 assert.equal(trackFormat({...truehd,'codec-profile':'TrueHD'}).atmos,false);
 assert.equal(trackFormat({...stereo,'codec-profile':joc['codec-profile']}).atmos,false);
});

test('prefer Atmos selects a verified compatible track of the current language and accessibility role',()=>{
 const supported=track=>supportsAudio(hdmi,track);
 assert.deepEqual(chooseAudio([stereo,joc],prefs,false,true,supported),{track:joc,bitstream:'eac3'});
 for(const track of [{...joc,lang:'fr'}, {...joc,'visual-impaired':true}, {...joc,commentary:true}, ddp]){
  assert.deepEqual(chooseAudio([stereo,track],prefs,false,true,supported),{track:stereo,bitstream:''});
 }
 const described={...joc,'visual-impaired':true};
 assert.deepEqual(chooseAudio([stereo,described],{...prefs,preferAudioDescription:true},false,true,supported),
  {track:described,bitstream:'eac3'});
 assert.deepEqual(chooseAudio([stereo,joc],prefs,true,true,supported),{track:stereo,bitstream:''});
});

test('outlet change or unsupported backend returns the selected track to decoded output',()=>{
 const selected={...joc,selected:true};
 const routes=[hdmi,{transport:'HDMI',formats:[codes('AC3')]},{transport:'Digital audio',formats:[codes('EAC3')]},null];
 const plans=routes.map(route=>chooseAudio([selected],prefs,false,true,track=>supportsAudio(route,track)));
 assert.deepEqual(plans.map(plan=>plan.bitstream),['eac3','','','']);
 assert.ok(plans.every(plan=>plan.track===selected));
 assert.equal(chooseAudio([selected],prefs,false,false,()=>true).bitstream,'');
 assert.equal(chooseAudio([selected],{...prefs,audioOutput:'decoded'},false,true,()=>true).bitstream,'');
 assert.equal(chooseAudio([{...ac3,selected:true}],{audioOutput:'passthrough'},false,true,
  track=>supportsAudio({transport:'Digital audio',formats:[codes('AC3')]},track)).bitstream,'ac3');
});

test('route must be a unique linked digital sink that advertises the actual codec and carrier rate',()=>{
 const nodeType='PipeWire:Interface:Node',linkType='PipeWire:Interface:Link';
 const source={type:nodeType,id:3,info:{props:{'media.class':'Stream/Output/Audio','application.process.id':123}}};
 const link={type:linkType,id:4,info:{state:'active','output-node-id':3,'input-node-id':9}};
 const sink={type:nodeType,id:9,info:{props:{'media.class':'Audio/Sink','api.alsa.path':'hdmi:0'},
  params:{EnumFormat:[codes('EAC3','AC3')]}}};
 const route=routedSink([source,link,sink],123);
 assert.equal(route.transport,'HDMI');
 assert.equal(supportsAudio(route,ddp),true);
 assert.equal(supportsAudio(route,truehd),false);
 assert.equal(supportsAudio({transport:'HDMI',formats:[{...codes('EAC3'),rate:48000}]},ddp),false);
 assert.equal(routedSink([source,link,sink],321),null);
 assert.equal(routedSink([source,sink],123),null);
 assert.equal(routedSink([source,link,sink,{...link,id:5,info:{...link.info,'input-node-id':10}}],123),null);
});

test('observed native output and source formats remain separate',()=>{
 const state={prefs,tracks:[{...joc,selected:true}],audioBackend:'pipewire',
  audioOutputParams:{format:'s16','channel-count':2},speed:1};
 const pcm=audioDetails(state,hdmi,'eac3',false);
 assert.equal(pcm.sourceAudio,'Dolby Atmos (Dolby Digital Plus / JOC)');
 assert.equal(pcm.output,'Stereo');
 assert.equal(pcm.encoded,false);
 const encoded=audioDetails({...state,audioOutputParams:{format:'spdif-eac3','channel-count':2}},hdmi,'eac3',false);
 assert.equal(encoded.output,'Encoded passthrough');
 assert.equal(encoded.encoded,true);
 assert.match(encoded.note,/Atmos rendering is not confirmed/);
 const unverified=audioDetails({...state,tracks:[{...ddp,selected:true}],audioBackend:'null'},null,'',true);
 assert.equal(unverified.output,'Pending');
 assert.equal(unverified.sourceAudio,'Dolby Digital Plus');
 assert.match(unverified.note,/Release name claims Atmos/);
});
