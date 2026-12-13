import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import {describeTorBoxFile} from '../lib/stream-playback-lookup.ts';

const hook = registerHooks({resolve(specifier,context,next) {
 return next(['./stream-catalog','./stream-playback-lookup'].includes(specifier) ? specifier + '.ts' : specifier,context);
}});
const {torBoxArtworkMatch} = await import('../lib/torbox-file-artwork.ts');
hook.deregister();

test('cleans technical release names while preserving years in the title', () => {
 const movie = describeTorBoxFile('Wicker.2026.1080p.AMZN.WEB-DL.DDP5.1.H.264-group.mkv');
 assert.deepEqual(movie,{title:'Wicker',kind:'movie',year:2026,format:'MKV'});
 assert.equal(describeTorBoxFile('2001.A.Space.Odyssey.1968.1080p.mkv').title,'2001 A Space Odyssey');
 assert.equal(describeTorBoxFile('Blade.Runner.2099.S01E01.mkv').title,'Blade Runner 2099');
 assert.equal(describeTorBoxFile('Ted S02E05 1080p.mkv').episode,5);
 assert.equal(describeTorBoxFile('Ted S02E05-E06.mkv').kind,undefined);
 assert.equal(describeTorBoxFile('Family recording.mp4').kind,undefined);
 assert.equal(describeTorBoxFile('Reunion.2020.At.Night.1080p.mp4').kind,undefined);
 assert.equal(describeTorBoxFile('Reunion.2020.Extended.Cut.1080p.mp4').year,2020);
});

test('only uses artwork for one compatible title with the same year or verified series name', () => {
 const filename='Spider-Man.Brand.New.Day.2026.1080p.WEB-DL.mkv';
 const file=describeTorBoxFile(filename);
 const matched={type:'movie',id:27,title:'Spider-Man: Brand New Day',year:2026,poster:'/right.jpg'};
 const other={...matched,id:13,year:2017,poster:'/other.jpg'};
 assert.deepEqual(torBoxArtworkMatch(filename,file,[other,matched]),{
  title:matched.title,poster:'https://image.tmdb.org/t/p/w185/right.jpg',
 });
 assert.equal(torBoxArtworkMatch(filename,file,[other]),undefined);
 assert.equal(torBoxArtworkMatch(filename,file,[matched,{...matched,id:28}]),undefined);
 assert.equal(torBoxArtworkMatch(filename,file,[{...matched,type:'tv'}]),undefined);
 assert.equal(torBoxArtworkMatch(filename,file,[{...matched,poster:'https://example.com/p.jpg'}])?.poster,undefined);
 const series='Blade.Runner.2099.S01E01.mkv';
 const candidate={type:'tv',id:28,title:'Blade Runner 2099',year:2026,poster:'/series.jpg'};
 assert.equal(torBoxArtworkMatch(series,describeTorBoxFile(series),[candidate])?.title,candidate.title);
});
