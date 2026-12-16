import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const source = new URL('../lib/stream-playback-lookup.ts',import.meta.url);

const dune = {title:'Dune',year:2021};
const office = {title:'The Office',year:2005,season:2,episode:1};
const officeUk = {title:'The Office',year:2001,season:2,episode:1};
const doctorWho = {title:'Doctor Who',year:2005,season:2,episode:1};
const classicDoctorWho = {title:'Doctor Who',year:1963,season:2,episode:1};

test('same-name titles auto-play only when the year, provider ID or folder confirms them',async () => {
 const {torBoxPlaybackMatch:match,torBoxAutoPlayConfidence:autoPlay,playbackLookup} = await import('../lib/stream-playback-lookup.ts');
 assert.equal(autoPlay,2);
 // Dune (2021) must never auto-play Dune (1984) or its sequel; a yearless file is review-only.
 assert.equal(match('Dune.1984.1080p.mkv','',dune),0);
 assert.equal(match('Dune.Part.Two.2024.mkv','',dune),0);
 assert.equal(match('Dune.2021.1080p.mkv','',dune),3);
 assert.ok(match('Dune.1080p.mkv','',dune) < autoPlay);
 // The Office US (2005) vs UK (2001).
 assert.ok(match('The.Office.S02E01.mkv','',office) < autoPlay);
 assert.ok(match('The.Office.S02E01.mkv','',officeUk) < autoPlay);
 assert.equal(match('The.Office.2005.S02E01.mkv','',office),3);
 assert.equal(match('The.Office.2001.S02E01.mkv','',office),0);
 assert.equal(match('S02E01.mkv','The Office (2001)/Season 2',office),0);
 assert.equal(match('The.Office.S02E01.mkv','The Office (2001)',office),0);
 assert.equal(match('S02E01.mkv','The Office (2005)/Season 2',office),2);
 // Doctor Who (1963) vs (2005).
 assert.equal(match('Doctor.Who.1963.S02E01.mkv','',doctorWho),0);
 assert.equal(match('Doctor.Who.2005.S02E01.mkv','',classicDoctorWho),0);
 assert.equal(match('Doctor.Who.2005.S02E01.mkv','',doctorWho),3);
 assert.ok(match('Doctor.Who.S02E01.mkv','',doctorWho) < autoPlay);
 assert.ok(match('Doctor.Who.S02E01.mkv','',{title:'Doctor Who',season:2,episode:1}) < autoPlay);
 // An agreeing provider ID (in the name, or a source queried by that ID) confirms a title-only episode.
 const withImdb = playbackLookup({...office,imdbId:'tt0386676'});
 assert.equal(withImdb.imdbId,'tt0386676');
 assert.ok(!playbackLookup({...office,imdbId:'not-an-id'}));
 assert.equal(match('The.Office.S02E01.tt0386676.mkv','',withImdb),3);
 assert.ok(match('The.Office.S02E01.tt0290978.mkv','',withImdb) < autoPlay);
 assert.equal(match('The.Office.S02E01.mkv','',office,false,true),3);
 // A year after the episode marker still agrees.
 assert.equal(match('The.Office.S02E01.2005.1080p.mkv','',office),3);
});

test('the Linux overlay matcher is the transpiled Orbit Web matcher',() => {
 const ts = require('typescript');
 const output = ts.transpileModule(readFileSync(source,'utf8'),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const expected = '// Generated from Orbit Web lib/stream-playback-lookup.ts.\n'+output;
 for (const copy of ['../../linux-overlay/connector-video-match.cjs',
  '../../linux-release/work/orbit-ui-native/source/connector-video-match.cjs']) {
  assert.equal(readFileSync(new URL(copy,import.meta.url),'utf8'),expected,copy);
 }
});
