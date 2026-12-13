import assert from 'node:assert/strict';
import test from 'node:test';
import {buildManualMediaRequest,normalizeManualMedia,parseManualMediaProvider} from '../lib/manual-media-provider.ts';

const profile = {
 version:1,id:'sample',name:'Sample',origin:'https://media.orbit.invalid.com',path:'/v1/catalog',
 auth:'bearer',resultsPath:'payload.results',queryParameter:'q',pageParameter:'page',
 fields:{id:'externalId',title:'display.title',type:'type',poster:'poster',description:'display.description'},
};

test('projects credential-free config and binds a request to its approved origin',()=>{
 assert.equal(Object.hasOwn(parseManualMediaProvider({...profile,token:'not-exported'}),'token'),false);
 assert.throws(()=>buildManualMediaRequest(profile,'https://unrelated.com',{bearerToken:'validtoken'}),/Approve/);
 const request=buildManualMediaRequest(profile,profile.origin,{bearerToken:'validtoken',query:'&token=override',page:2});
 const url=new URL(request.url);
 assert.equal(url.origin,profile.origin);
 assert.equal(url.searchParams.get('q'),'&token=override');
 assert.equal(url.searchParams.get('token'),null);
 assert.equal(url.searchParams.get('page'),'2');
 assert.equal(request.headers.get('Authorization'),'Bearer validtoken');
 assert.equal(request.redirect,'error');
 assert.equal(request.credentials,'omit');
});

test('rejects unsafe URL forms, embedded query strings and prototype mapping paths',()=>{
 for(const origin of ['http://api.mysite.com','https://127.0.0.1','https://api.local','https://api.mysite.com:8443','https://a:b@api.mysite.com']){
  assert.throws(()=>parseManualMediaProvider({...profile,origin}),/HTTPS/);
 }
 for(const path of ['//other.com','/v1?key=x','/v1/../other','/v1/%2fother']){
  assert.throws(()=>parseManualMediaProvider({...profile,path}),/relative/);
 }
 assert.throws(()=>parseManualMediaProvider({...profile,fields:{...profile.fields,id:'constructor.id'}}),/external ID/);
});

test('normalizes distinct media by provider, type and ID with explicit missing artwork',()=>{
 const entry={externalId:17,display:{title:' Show '},type:'tv',poster:'http://local.host/p.jpg'};
 const {items,truncated}=normalizeManualMedia(profile,{payload:{results:[
  entry,{...entry,display:{title:'duplicate'}},{...entry,type:'movie'},
  {...entry,externalId:'',display:{title:'invalid'}},{...entry,type:'episode'},
 ]}});
 assert.deepEqual(items.map(item=>[item.key,item.title,item.poster]),[
  ['sample:tv:17','Show',undefined],['sample:movie:17','Show',undefined],
 ]);
 assert.equal(truncated,false);
 assert.throws(()=>normalizeManualMedia(profile,{payload:{results:null}}),/array/);
});

test('limits normalization work for oversized result lists',()=>{
 const entries=Array.from({length:120},(_,index)=>({externalId:index,display:{title:'Title '+index},type:'tv'}));
 const result=normalizeManualMedia(profile,{payload:{results:entries}});
 assert.equal(result.items.length,100);
 assert.equal(result.truncated,true);
});

test('requires test queries for search-only mappings',()=>{
 const searchProfile = {...profile,catalog:false};
 assert.throws(()=>parseManualMediaProvider({...searchProfile,queryParameter:undefined}),/Search-only/);
 assert.throws(()=>buildManualMediaRequest(searchProfile,profile.origin,{bearerToken:'validtoken'}),/search query/);
 const request=buildManualMediaRequest(searchProfile,profile.origin,{bearerToken:'validtoken',query:'Pilot'});
 assert.equal(new URL(request.url).searchParams.get('q'),'Pilot');
});

test('maps only explicit direct media links from the approved provider origin',()=>{
 const mapping = {...profile,resultsPath:'results',fields:{id:'id',title:'title',type:'type',playback:'play'}};
 const {items} = normalizeManualMedia(mapping,{results:[
  {id:1,title:'Local feed item',type:'movie',play:'/authorized/video.webm'},
  {id:2,title:'Other host',type:'movie',play:'https://another.example/v.mp4'},
  {id:3,title:'HTML embed',type:'movie',play:'/iframe'},
  {id:4,title:'Credential URL',type:'movie',play:'https://user:secret@media.orbit.invalid.com/v.mp4'},
 ]});
 assert.equal(items.find(item=>item.externalId==='1')?.playback,profile.origin+'/authorized/video.webm');
 assert.ok(items.filter(item=>item.externalId!=='1').every(item=>!item.playback));
});
