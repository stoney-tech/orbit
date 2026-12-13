import assert from 'node:assert/strict';
import {test} from 'node:test';
import {newHomeRow,normalizeHomeLayout,selectHomeRowItems} from '../lib/stream-home-rows.ts';

test('keeps validated rows in user order and retains unavailable provider choices', () => {
 const first = {...newHomeRow(),title:' My originals ',provider:'manual:old-service',limit:999};
 const second = {...newHomeRow(),enabled:false,year:2020};
 const result = normalizeHomeLayout({version:1,automatic:false,rows:[first,second,{...first,title:'duplicate'},null]});
 assert.deepEqual(result.rows,[{...first,title:'My originals',limit:30},second]);
 assert.equal(result.automatic,false);
 assert.deepEqual(normalizeHomeLayout({version:2,rows:[first]}).rows,[]);
});

test('filters provider, genre, date and type before stable ranking and deduplication', () => {
 const item = {provider:'tmdb',type:'tv',year:2020,genres:[18],key:'one',title:'One',rating:4};
 const second = {...item,key:'two',title:'Two',rating:8};
 const config = {...newHomeRow(),provider:'tmdb',type:'tv',year:2020,genreId:18,sort:'rating',limit:2};
 const results = selectHomeRowItems([item,{...item,provider:'manual:foo'},second,second,{...item,key:'wrong',year:2021}],config);
 assert.deepEqual(results,[second,item]);
});
