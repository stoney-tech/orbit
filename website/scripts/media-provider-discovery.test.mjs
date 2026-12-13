import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverManualMediaProviders,fetchPublicMediaSpecification,parsePublicSpecificationUrl} from '../lib/media-provider-discovery.ts';
import {parseManualMediaProvider} from '../lib/manual-media-provider.ts';

const item = {type:'object', properties:{
 id:{type:'integer'}, title:{type:'string'}, type:{type:'string', enum:['movie','tv']},
}};
const response = schema => ({responses:{200:{content:{'application/json':{schema}}}}});
const list = {type:'array', items:item};
const spec = paths => ({openapi:'3.1.0',servers:[{url:'https://catalog.example.org/api'}],paths});
const discover = (document, type) => discoverManualMediaProviders(JSON.stringify(document),type).map(parseManualMediaProvider);

test('discovers a local ref and documented search and page parameters', () => {
 const document = spec({'/catalog':{get:{
  ...response({type:'object',properties:{data:{type:'array',items:{$ref:'#/components/schemas/Title'}}}}),
  parameters:[{in:'query',name:'q',required:true,schema:{type:'string'}},{in:'query',name:'page',schema:{type:'integer'}}],
 }}});
 document.components = {schemas:{Title:item}};
 const [profile] = discover(document);
 assert.equal(profile.origin,'https://catalog.example.org');
 assert.equal(profile.path,'/api/catalog');
 assert.equal(profile.resultsPath,'data');
 assert.equal(profile.catalog,false);
 assert.equal(profile.queryParameter,'q');
 assert.equal(profile.pageParameter,'page');
 assert.equal(profile.fields.type,'type');
});

test('discovers a root Swagger array with an explicitly selected media type', () => {
 const document = {swagger:'2.0',schemes:['https'],host:'catalog.example.org',basePath:'/v1',
  produces:['application/json'],paths:{'/movies':{get:{responses:{200:{schema:{
   ...list,items:{...item,properties:{id:item.properties.id,title:item.properties.title}},
  }}}}}}};
 assert.throws(() => discover(document), /No supported/);
 const [profile] = discover(document,'movie');
 assert.equal(profile.path,'/v1/movies');
 assert.equal(profile.resultsPath,'');
 assert.equal(profile.mediaType,'movie');
});

test('allows documented bearer previews without emitting credentials', () => {
 const document = spec({'/catalog':{get:response(list)}});
 document.security = [{Provider:[]}];
 document.components = {securitySchemes:{Provider:{type:'http',scheme:'bearer'}}};
 const [profile] = discover(document);
 assert.equal(profile.auth,'bearer');
 document.components.securitySchemes.Provider = {type:'apiKey',in:'query',name:'key'};
 assert.throws(() => discover(document), /No supported/);
});

test('rejects unsupported references, ambiguous arrays and required arguments', () => {
 for (const get of [
  response({type:'array',items:{$ref:'https://catalog.example.org/components.json#/Title'}}),
  response({type:'object',properties:{movies:list,series:list}}),
  {...response(list),parameters:[{in:'query',name:'region',required:true,schema:{type:'string'}}]},
  {...response(list),servers:[{url:'http://localhost/api'}]},
 ]) assert.throws(() => discover(spec({'/catalog':{get}})), /No supported/);
 assert.throws(() => discoverManualMediaProviders(' '.repeat(256001)), /under 256,000/);
});

test('requires an explicit public HTTPS JSON documentation address', () => {
 assert.equal(parsePublicSpecificationUrl('https://catalog.example.org/openapi/v1.json').origin,'https://catalog.example.org');
 for (const invalid of [
  'http://catalog.example.org/openapi.json','https://user:token@catalog.example.org/openapi.json',
  'https://catalog.example.org/openapi.json?token=test','https://catalog.example.org/openapi.json#key',
  'https://catalog.example.org:444/openapi.json','https://localhost/openapi.json',
  'https://provider.internal/openapi.json','https://127.0.0.1/openapi.json',
 ]) assert.throws(() => parsePublicSpecificationUrl(invalid),/public HTTPS/);
});

test('loads only a bounded, credential-free JSON response from the selected origin', async t => {
 globalThis.window = {location:{origin:'https://orbitmedia.app'}};
 t.after(() => {delete globalThis.window;});
 let fixture = Response.json(spec({'/catalog':{get:response(list)}}));
 const request = t.mock.method(globalThis,'fetch', async (url, options) => {
  assert.equal(url.href,'https://catalog.example.org/openapi.json');
  assert.equal(options.mode,'cors');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.referrerPolicy,'no-referrer');
  assert.deepEqual(options.headers,{Accept:'application/json'});
  return fixture;
 });
 const url = 'https://catalog.example.org/openapi.json';
 const text = await fetchPublicMediaSpecification(url);
 assert.equal(discoverManualMediaProviders(text).length,1);
 fixture = new Response('<html>Docs</html>',{headers:{'Content-Type':'text/html'}});
 await assert.rejects(fetchPublicMediaSpecification(url),/must return JSON/);
 fixture = new Response('x'.repeat(256001),{headers:{'Content-Type':'application/json'}});
 await assert.rejects(fetchPublicMediaSpecification(url),/256,000 bytes/);
 await assert.rejects(fetchPublicMediaSpecification('https://orbitmedia.app/spec'),/external documentation origin/);
 assert.equal(request.mock.callCount(),3);
});
