const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {torBoxPlaybackMatch:match,torBoxAutoPlayConfidence,playbackLookup}=require('../connector-video-match.cjs');
const {createQualitySession,reviewMessage}=require('../source-quality.cjs');

const office={title:'The Office',year:2005,season:2,episode:1};
const doctorWho={title:'Doctor Who',year:2005,season:2,episode:1};

test('wrong-media regressions: same-name titles need a year, provider ID or folder',()=>{
 assert.equal(torBoxAutoPlayConfidence,2);
 assert.equal(match('Dune.1984.1080p.mkv','',{title:'Dune',year:2021}),0);
 assert.equal(match('Dune.2021.1080p.mkv','',{title:'Dune',year:2021}),3);
 assert.ok(match('Dune.1080p.mkv','',{title:'Dune',year:2021})<torBoxAutoPlayConfidence);
 assert.ok(match('The.Office.S02E01.mkv','',office)<torBoxAutoPlayConfidence);
 assert.equal(match('The.Office.2001.S02E01.mkv','',office),0);
 assert.equal(match('S02E01.mkv','The Office (2001)/Season 2',office),0);
 assert.equal(match('The.Office.2005.S02E01.mkv','',office),3);
 assert.equal(match('Doctor.Who.1963.S02E01.mkv','',doctorWho),0);
 assert.equal(match('Doctor.Who.2005.S02E01.mkv','',doctorWho),3);
 assert.ok(match('Doctor.Who.S02E01.mkv','',doctorWho)<torBoxAutoPlayConfidence);
 assert.equal(match('Doctor.Who.S02E01.tt0436992.mkv','',playbackLookup({...doctorWho,imdbId:'tt0436992'})),3);
});

test('title-only account files are held for review instead of auto-playing',async()=>{
 const signed=[],stages=[];
 const session=createQualitySession({lookup:doctorWho,maximum:0,signal:new AbortController().signal,
  owned:async()=>[{reference:{kind:'torrent',torrentId:5,fileId:1},quality:'1080p',confidence:1}],
  discover:async()=>({candidates:[]}),stage:({stage})=>stages.push(stage),
  sign:async reference=>{signed.push(reference.torrentId);return 'https://fixture.invalid/'+reference.torrentId;}});
 const error=await session.next().then(()=>null,error=>error);
 assert.ok(error,'a review-only file must not auto-play');
 assert.equal(error.message,reviewMessage);
 assert.equal(error.reason,'review');
 assert.equal(error.sources.length,1);
 assert.match(error.sources[0].label,/Needs review/);
 assert.deepEqual(signed,[]);
 assert.ok(stages.includes('search-review'));
 // An explicit choice still plays the reviewed file.
 assert.equal((await session.choose(error.sources[0].id)).url,'https://fixture.invalid/5');
});

test('an exact file still auto-plays ahead of a higher-quality review-only file',async()=>{
 const session=createQualitySession({lookup:doctorWho,maximum:0,signal:new AbortController().signal,
  owned:async()=>[{reference:{kind:'torrent',torrentId:1,fileId:0},quality:'2160p',confidence:1},
   {reference:{kind:'torrent',torrentId:2,fileId:0},quality:'1080p',confidence:3}],
  discover:async()=>({candidates:[]}),stage:()=>{},sign:async reference=>'https://fixture.invalid/'+reference.torrentId});
 assert.equal((await session.next()).url,'https://fixture.invalid/2');
});

const norbits=[path.join(__dirname,'../../linux-release/work/orbit-ui-native/checkpoint/app.asar.unpacked/norbits'),
 path.join(__dirname,'../../checkpoint/app.asar.unpacked/norbits')].find(dir=>fs.existsSync(path.join(dir,'norbits_torbox.py')));
const python=spawnSync('python3',['--version']).status===0;
test('the Linux Python resolver checks the movie title and year before picking the largest file',
 {skip:!norbits?'checkpoint norbits not present':!python?'python3 unavailable':false},()=>{
 const script=[
  'import json,sys',
  'sys.path.insert(0,sys.argv[1])',
  'from norbits_torbox import _movie_files',
  'def pick(files,torrent,year):',
  ' kept=_movie_files([{"name":n,"size":s} for n,s in files],torrent,["Dune"],year)',
  ' return [f["name"] for f in kept]',
  'print(json.dumps([',
  ' pick([["Dune.1984.1080p.mkv",9]],"Dune.1984",2021),',
  ' pick([["Dune.2021.1080p.mkv",5]],"Dune.2021.1080p",2021),',
  ' pick([["Dune.1080p.mkv",5]],"Dune.1080p",2021),',
  ' pick([["Dune.Part.Two.2024.mkv",9]],"Dune.Part.Two.2024",2021),',
  ' pick([["Dune.1984.mkv",9],["Dune.2021.mkv",5]],"Dune Collection",2021),',
  ']))',
 ].join('\n');
 const result=spawnSync('python3',['-c',script,norbits],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.deepEqual(JSON.parse(result.stdout),[[],['Dune.2021.1080p.mkv'],[],[],['Dune.2021.mkv']]);
});
