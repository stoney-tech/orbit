import assert from 'node:assert/strict';
import test from 'node:test';
import {buildManualMediaRequest,normalizeManualMedia,parseManualMediaProvider} from '../lib/manual-media-provider.ts';
import {projectProviderXml} from '../lib/media-provider-xml.ts';

const profile = {
 version:1,id:'xml-catalogue',name:'XML fixture',origin:'https://media.example.org',
 path:'/v1/list',format:'xml',resultsPath:'items.video',auth:'none',mediaType:'movie',
 fields:{id:'attributes.id',title:'title',description:'details.overview.text'},
};
const node = (localName,children=[],textContent='',attributes=[]) => ({
 localName,children,textContent,attributes,namespaceURI:null,
});
const attribute = (name,value) => ({name,value,namespaceURI:null});
function fakeParser(t,root) {
 const before = globalThis.DOMParser;
 globalThis.DOMParser = class {
  parseFromString(markup,type) {
   assert.equal(type,'application/xml');
   assert.doesNotMatch(markup,/<!DOCTYPE/);
   return {documentElement:root,doctype:null,getElementsByTagName:() => []};
  }
 };
 t.after(() => {
  if (before) globalThis.DOMParser = before;
  else delete globalThis.DOMParser;
 });
}

test('XML format uses explicit negotiation and a required relative results path', () => {
 assert.equal(parseManualMediaProvider(profile).format,'xml');
 assert.equal(buildManualMediaRequest(profile,profile.origin).headers.get('Accept'),'application/xml, text/xml');
 assert.equal(buildManualMediaRequest({...profile,format:undefined},profile.origin).headers.get('Accept'),'application/json');
 assert.throws(() => parseManualMediaProvider({...profile,resultsPath:''}),/results field path/);
 assert.throws(() => parseManualMediaProvider({...profile,format:'yaml'}),/JSON or XML/);
});

test('XML projection maps nested text and attributes without joining duplicate names', t => {
 const item = node('video',[
  node('title',[],' Example Movie '),
  node('details',[node('overview',[],'Summary',[attribute('lang','en')])]),
 ],'', [attribute('id','107')]);
 const root = node('catalogue',[node('items',[item,item])]);
 fakeParser(t,root);
 const result = normalizeManualMedia(profile,projectProviderXml('<?xml version="1.0" encoding="UTF-8"?><catalogue/>',profile.resultsPath));
 assert.deepEqual(result.items.map(({key,title,description}) => ({key,title,description})),[
  {key:'xml-catalogue:movie:107',title:'Example Movie',description:'Summary'},
 ]);
 assert.throws(() => projectProviderXml('<catalogue/>','missing.video'),/intermediate XML/);
 assert.deepEqual(normalizeManualMedia({...profile,resultsPath:'empty'},projectProviderXml('<catalogue/>','empty')).items,[]);
});

test('XML rejects declarations before any parser call', () => {
 // Node has no DOMParser, so parsing any of these would fail differently.
 assert.throws(() => projectProviderXml('<!DOCTYPE catalogue><catalogue/>','items.video'),/document types/);
 assert.throws(() => projectProviderXml('<?tool instructions?><catalogue/>','items.video'),/processing instructions/);
 assert.throws(() => projectProviderXml('<?xml version="1.0" encoding="ISO-8859-1"?><catalogue/>','items.video'),/UTF-8/);
 assert.throws(() => projectProviderXml('<catalogue/>','items.constructor'),/relative to the root/);
});

test('XML rejects reserved component names', t => {
 fakeParser(t,node('catalogue',[node('constructor')]));
 assert.throws(() => projectProviderXml('<catalogue/>','items.video'),/simple, unqualified names/);
});

test('XML limits traversal depth', t => {
 let child = node('video');
 for (let pass=0;pass<25;pass++) child = node('part',[child]);
 fakeParser(t,node('catalogue',[child]));
 assert.throws(() => projectProviderXml('<catalogue/>','items.video'),/too deeply nested/);
});
