import assert from 'node:assert/strict';
import {test} from 'node:test';
import {rankForYou} from '../lib/stream-recommendations.ts';

const base = {type:'movie',poster:null,rating:7};
const watch = {...base,id:1,title:'Watched',genres:[18],description:'A familiar cottage in winter'};
const similar = {...base,id:2,title:'Similar',genres:[18],description:'A familiar winter'};
const random = {...base,id:3,title:'Random',genres:[28],popularity:80};
const input = {watchedKeys:[],savedKeys:[],completedKeys:[],preferredGenres:[],hideCompleted:true};
test('cold start uses catalogue signals and personalized results learn from viewing activity', () => {
 assert.equal(rankForYou([similar,random],input).items[0],random);
 const ranked = rankForYou([watch,random,similar],{...input,watchedKeys:['movie:1'],completedKeys:['movie:1']});
 assert.equal(ranked.personalized,true);
 assert.deepEqual(ranked.items,[similar,random]);
 assert.equal(rankForYou([random,similar],{...input,preferredGenres:[18]}).items[0],similar);
});
test('preferences hide completed titles and keep ties deterministic', () => {
 const variant = {...similar,id:4};
 assert.deepEqual(rankForYou([variant,similar],input).items,[similar,variant]);
 assert.deepEqual(rankForYou([similar,variant],{...input,completedKeys:['movie:2']}).items,[variant]);
});
