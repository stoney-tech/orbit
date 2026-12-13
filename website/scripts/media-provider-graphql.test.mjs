import assert from 'node:assert/strict';
import test from 'node:test';
import {buildManualMediaRequest,normalizeManualMedia,parseManualMediaProvider} from '../lib/manual-media-provider.ts';

const query = `
 # Comment removed before saving.
 query Catalogue($q:String, $page:Int!, $limit:Int!) {
  movies(search:$q, page:$page, limit:$limit) { id title }
 }
`;
const profile = {
 version:1,id:'graph-test',name:'GraphQL example',origin:'https://media.example.org',path:'/graphql',
 resultsPath:'data.movies',queryParameter:'q',pageParameter:'page',
 auth:'bearer',mediaType:'movie',fields:{id:'id',title:'title'},
 graphql:{query,variables:{limit:20}},
};

test('GraphQL sends a single named query and structured variables to the exact approved origin',async () => {
 const input = 'Example " } mutation Example { removeEverything }';
 const request = buildManualMediaRequest(profile,profile.origin,{query:input,page:2,bearerToken:'fake-key-123'});
 const body = await request.json();
 assert.equal(request.method,'POST');
 assert.equal(request.url,profile.origin + '/graphql');
 assert.equal(request.headers.get('Accept'),'application/graphql-response+json, application/json');
 assert.equal(request.headers.get('Content-Type'),'application/json');
 assert.equal(request.headers.get('Authorization'),'Bearer fake-key-123');
 assert.equal(request.credentials,'omit');
 assert.equal(request.redirect,'error');
 assert.equal(body.operationName,'Catalogue');
 assert.deepEqual(body.variables,{limit:20,q:input,page:2});
 assert.doesNotMatch(body.query,/removeEverything|Comment removed/);
 assert.throws(() => buildManualMediaRequest(profile,'https://other.example.org',{bearerToken:'fake-key-123'}),/Approve/);
});

test('GraphQL mapping accepts an envelope and projects only declared configuration fields', () => {
 const supported = parseManualMediaProvider({...profile,token:'discard',graphql:{...profile.graphql,secret:'discard'}});
 assert.equal(Object.hasOwn(supported,'token'),false);
 assert.equal(Object.hasOwn(supported.graphql,'secret'),false);
 assert.deepEqual(normalizeManualMedia(supported,{data:{movies:[{id:47,title:'Example movie'}]}})
  .items.map(item => item.key),['graph-test:movie:47']);
 assert.throws(() => parseManualMediaProvider({...profile,format:'xml'}),/GraphQL responses use JSON/);
 assert.throws(() => parseManualMediaProvider({...profile,resultsPath:'movies'}),/starting with data/);
});

test('GraphQL query policy rejects alternate operations, malformed syntax and unbounded document features', () => {
 for (const source of [
  'mutation Erase { eraseEverything }',
  'query Valid { movies { id } } mutation Erase { eraseEverything }',
  'subscription Watch { events { id } }',
  '{ movies { id } }',
  'query Broken { movies { id ',
  'query Test { __schema { types { name } } }',
  'query Test { movies(term:"literal") { id } }',
  'query Test { movies { ...Movie } } fragment Movie on Movie { id }',
  'query Test { movies @skip(if:true) { id } }',
  'query Test { movies { ' + 'a { '.repeat(10) + 'id' + ' }'.repeat(12),
 ]) {
  assert.throws(() => parseManualMediaProvider({...profile,queryParameter:undefined,pageParameter:undefined,
   graphql:{query:source}}),/query|GraphQL/);
 }
});

test('GraphQL variables reject credential fields, wrong input types and missing values', () => {
 const graph = (source,variables) => ({...profile,graphql:{query:source,variables}});
 assert.throws(() => parseManualMediaProvider(graph(query,{limit:20,q:'no'})),/other than search and page/);
 assert.throws(() => parseManualMediaProvider(graph(query,{})),/each required/);
 assert.throws(() => parseManualMediaProvider(graph(query.replace('$q:String','$q:Int'),{limit:20})),/declared as String/);
 assert.throws(() => parseManualMediaProvider(graph(query.replace('$q:String','$q:String!'),{limit:20})),/search-only/);
 assert.doesNotThrow(() => parseManualMediaProvider({...graph(query.replace('$q:String','$q:String!'),{limit:20}),catalog:false}));
 assert.throws(() => parseManualMediaProvider(graph(query.replace('$limit:Int!','$apiKey:Int!').replace('limit:$limit','limit:$apiKey'),{apiKey:2})),/credentials/);
});
