import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {createRequire} from 'node:module';

const [overlay,media,capture]=process.argv.slice(2).map(value=>path.resolve(value));
const require=createRequire(import.meta.url);
const {playbackExtras,releaseContext}=require(path.join(overlay,'playback-extras.cjs'));
const workspace=mkdtempSync(path.join(os.tmpdir(),'orbit-subtitle-native-'));
let input=path.join(workspace,'generated.srt');
const endpoint=path.join(workspace,'mpv.sock');
writeFileSync(input,'1\n00:00:03,200 --> 00:00:04,300\n字幕を確認\nOrbit external caption\n');
const player=spawn('mpv',['--no-config','--vo=x11','--ao=null','--force-window=yes','--pause','--sub-auto=no','--sid=no',
 '--input-ipc-server='+endpoint,'--',media],{stdio:'ignore'});
const exited=once(player,'exit');
let wire,session;
async function until(probe,label){
 for(let i=0;i<120;i++){
  if(await probe())return;
  await delay(50);
 }
 throw Error('Timed out waiting for '+label);
}
try {
 await until(()=>existsSync(endpoint),'native mpv IPC');
 wire=net.createConnection(endpoint);
 await once(wire,'connect');
 let id=0;
 const pending=new Map();
 createInterface({input:wire}).on('line',line=>{
  const reply=JSON.parse(line);
  pending.get(reply.request_id)?.(reply);
 });
 function request(command){
  const requestId=++id;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('MPV reply deadline'));},2000);
   pending.set(requestId,reply=>{clearTimeout(timer);pending.delete(requestId);resolve(reply.data);});
   wire.write(JSON.stringify({command,request_id:requestId})+'\n');
  });
 }
 const read=name=>request(['get_property',name]);
 const seek=position=>request(['seek',position,'absolute+exact']);
 let tracks=[];
 const refresh=async()=>{tracks=await read('track-list')??[];await session.prepared();};
 const service=playbackExtras({app:{getPath:()=>workspace,getVersion:()=>'1.0'},
  safeStorage:{isEncryptionAvailable:()=>false},dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[input]})}});
 const {context,localVideo}=releaseContext('fixture-subtitles',{},media,'generated-release',1,2);
 session=service.session(context,localVideo,()=>tracks,command=>void request(command),()=>{});
 await until(async()=>{await refresh();return tracks.some(t=>t.type==='sub');},'embedded subtitle track');
 session.choose(tracks.find(t=>t.type==='sub').id);
 await seek(1.3);
 await until(async()=> (await read('sub-text'))?.includes('Orbit embedded subtitle test'),'actual embedded text');
 const importStarted=performance.now();
 await session.actions.subtitleImport();
 await until(async()=>{await refresh();return tracks.some(t=>t.type==='sub'&&t.external&&t.selected);},'actual selected SRT track');
 if(process.env.ORBIT_QA_PROFILE==='1')console.log(JSON.stringify({subtitleAttachMs:Math.round(performance.now()-importStarted)}));
 await seek(3.45);
 await until(async()=> (await read('sub-text'))?.includes('字幕を確認\nOrbit external caption'),'actual UTF-8 subtitle text');
 if(capture)execFileSync('ffmpeg',['-v','error','-f','x11grab','-video_size','1024x768','-draw_mouse','0',
  '-i',process.env.DISPLAY,'-frames:v','1','-threads','1','-y',capture]);
 assert.equal(session.actions.subtitleTiming(5),true);
 assert.equal(await read('sub-delay'),.5);
 await seek(3.46);
 await until(async()=> !(await read('sub-text')),'positive delay postpones the cue');
 await seek(4.1);
 await until(async()=> (await read('sub-text'))?.includes('Orbit external caption'),'delayed cue reappears');
 for(const [suffix,text,label] of [
  ['vtt','WEBVTT\n\n00:03.200 --> 00:04.300\nOrbit WebVTT caption\n','Orbit WebVTT caption'],
  ['ass','[Script Info]\nScriptType: v4.00+\nPlayResX: 480\nPlayResY: 270\n\n[V4+ Styles]\n'+
   'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n'+
   'Style: Default,DejaVu Sans,26,&H00FFFF00,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,5,5,18,1\n\n'+
   '[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n'+
   'Dialogue: 0,0:00:03.20,0:00:04.30,Default,,0,0,0,,Orbit ASS caption\n','Orbit ASS caption'],
 ]){
  input=path.join(workspace,'generated.'+suffix);
  writeFileSync(input,text);
  await session.actions.subtitleImport();
  await until(async()=>{
   await refresh();
   return tracks.some(track=>track.selected&&track['external-filename']?.endsWith('.'+suffix));
  },'active '+suffix+' track');
  assert.equal(await read('sub-delay'),0,'new track receives its own timing');
  await seek(3.4);
  await until(async()=> (await read('sub-text'))?.includes(label),'mpv renders '+suffix);
 }
 session.choose('no');
 await until(async()=> !(await read('sub-text')),'Off');
 assert.equal(await read('pause'),true);
 assert.ok((await read('audio-params')).samplerate>0);
 console.log('PASS Linux mpv with packaged subtitle worker: embedded, UTF-8 SRT, WebVTT, styled ASS, per-track delay, Off and preserved pause/audio. The dialog used a controlled file path.');
}finally{
 session?.close();wire?.destroy();player.kill();await exited;
 rmSync(workspace,{recursive:true,force:true});
}
