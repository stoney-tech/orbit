import {Kind} from 'graphql/language/kinds.js';
import {parse} from 'graphql/language/parser.js';
import {print} from 'graphql/language/printer.js';
import {visit} from 'graphql/language/visitor.js';

/** Versioned catalogue mappings. This module does not perform network requests. */
type GraphVariable = string | number | boolean | null;
type GraphQuery = {
 query:string;
 operationName:string;
 variables:Record<string,GraphVariable>;
};
type FieldMap = {
 id: string;
 title: string;
 type?: string;
 description?: string;
 releaseDate?: string;
 poster?: string;
 playback?: string;
 imdbId?: string;
};

export type ManualMediaProvider = {
 version: 1;
 id: string;
 name: string;
 origin: string;
 path: string;
 resultsPath: string;
 format?: 'json' | 'xml';
 graphql?: GraphQuery;
 catalog?: boolean;
 enabled?: boolean;
 priority?: number;
 refreshMinutes?: number;
 queryParameter?: string;
 pageParameter?: string;
 auth: 'none' | 'bearer';
 mediaType?: 'movie' | 'tv';
 fields: FieldMap;
};

export type ProviderMedia = {
 key: string;
 providerId: string;
 externalId: string;
 type: 'movie' | 'tv';
 title: string;
 description?: string;
 releaseDate?: string;
 poster?: string;
 playback?: string;
 imdbId?: string;
};

const fieldNames = ['id', 'title', 'type', 'description', 'releaseDate', 'poster', 'playback', 'imdbId'] as const;
const blockedFields = new Set(['__proto__','prototype','constructor']);
const parameter = /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;
const maxResults = 100;

function record(value: unknown): Record<string, unknown> | undefined {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return;
 const prototype = Object.getPrototypeOf(value);
 if (prototype === Object.prototype || prototype === null) return value as Record<string, unknown>;
}

function fieldPath(value: unknown, allowRoot = false): value is string {
 if (allowRoot && value === '') return true;
 if (typeof value !== 'string' || value.length > 200) return false;
 const parts = value.split('.');
 return parts.length <= 8 && parts.every(part => parameter.test(part) && !blockedFields.has(part));
}

function own(value: unknown, key: string): unknown {
 const object = record(value);
 return object && Object.getOwnPropertyDescriptor(object,key)?.value;
}

function read(value: unknown, path: string): unknown {
 return path ? path.split('.').reduce<unknown>(own,value) : value;
}

function originOf(value: unknown) {
 if (typeof value !== 'string' || value.length > 300) throw Error('Enter an HTTPS provider origin.');
 const url = URL.parse(value);
 if (!url || url.protocol !== 'https:' || value !== url.origin || url.port ||
     !/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
     /\.(?:localhost|local|internal|test|invalid|example)$/i.test(url.hostname)) {
  throw Error('Use a public HTTPS provider origin without a path, port or credentials.');
 }
 return url.origin;
}

function parseGraphQuery(value:unknown, browse:boolean, search?:string, page?:string):GraphQuery | undefined {
 if (value === undefined) return;
 const config = record(value);
 if (!config || typeof config.query !== 'string' || !config.query.trim() || config.query.length > 6000) {
  throw Error('Enter a GraphQL query under 6,000 characters.');
 }
 let document;
 try {document = parse(config.query,{noLocation:true,maxTokens:600});}
 catch {throw Error('Enter a valid GraphQL query with at most 600 tokens.');}
 const [operation] = document.definitions;
 if (document.definitions.length !== 1 || operation.kind !== Kind.OPERATION_DEFINITION ||
     operation.operation !== 'query' || !operation.name) {
  throw Error('Enter one named GraphQL query. Mutations, subscriptions, and fragment definitions are unsupported.');
 }
 let depth = 0;
 visit(operation,{
  Field:{
   enter(field) {
    if (++depth > 8 || field.name.value.startsWith('__')) throw Error('GraphQL queries cannot exceed eight field levels or use introspection.');
   },
   leave() {depth--;}
  },
  Directive() {throw Error('GraphQL directives are unsupported in catalogue mappings.');},
  FragmentSpread() {throw Error('Use inline selections in a GraphQL catalogue query.');},
  StringValue() {throw Error('Put GraphQL text values in named variables rather than inline strings.');},
 });
 const definitions = new Map<string,{type:string;required:boolean}>();
 for (const definition of operation.variableDefinitions ?? []) {
  const name = definition.variable.name.value;
  const type = definition.type.kind === Kind.NON_NULL_TYPE ? definition.type.type : definition.type;
  if (!parameter.test(name) || blockedFields.has(name) || /(?:password|token|secret|api_?key|authorization)/i.test(name) ||
      definitions.has(name) || type.kind !== Kind.NAMED_TYPE) {
   throw Error('Use distinct named scalar variables. Enter credentials only in the authentication form.');
  }
  definitions.set(name,{type:type.name.value,
   required:definition.type.kind === Kind.NON_NULL_TYPE && definition.defaultValue === undefined});
 }
 if (search && definitions.get(search)?.type !== 'String') throw Error('The GraphQL search variable must be declared as String.');
 if (page && definitions.get(page)?.type !== 'Int') throw Error('The GraphQL page variable must be declared as Int.');
 const configured = record(config.variables);
 if (config.variables !== undefined && (!configured || Object.keys(configured).length > 16)) {
  throw Error('Provide at most 16 fixed GraphQL variables.');
 }
 const variables:Record<string,GraphVariable> = Object.create(null);
 for (const [name,variable] of Object.entries(configured ?? {})) {
  if (!definitions.has(name) || name === search || name === page || (
   variable !== null && typeof variable !== 'boolean' &&
   !(typeof variable === 'string' && variable.length <= 200) &&
   !(typeof variable === 'number' && Number.isFinite(variable))
  )) throw Error('Fixed GraphQL variables must match declared scalar variables other than search and page.');
  variables[name] = variable as GraphVariable;
 }
 for (const [name,definition] of definitions) {
  if (definition.required && name !== page && (name !== search || browse) && !(name in variables)) {
   throw Error(name === search ? 'Use a nullable GraphQL search variable or make this provider search-only.' :
    'Set a fixed value for each required GraphQL variable.');
  }
 }
 return {query:print(document),operationName:operation.name.value,variables};
}

export function parseManualMediaProvider(value: unknown): ManualMediaProvider {
 const input = record(value);
 if (!input || input.version !== 1 || typeof input.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(input.id) ||
     typeof input.name !== 'string' || !input.name.trim() || input.name.length > 120) {
  throw Error('Invalid provider profile.');
 }
 const origin = originOf(input.origin);
 const path = input.path;
 if (typeof path !== 'string' || path.length > 500 || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(path)) {
  throw Error('Use a relative provider path such as /v1/catalog.');
 }
 const format = input.format;
 if (format !== undefined && format !== 'json' && format !== 'xml') throw Error('The provider format must be JSON or XML.');
 const resultsPath = input.resultsPath;
 if (!fieldPath(resultsPath,format !== 'xml')) throw Error('Invalid results field path.');
 const source = record(input.fields);
 if (!source || !fieldPath(source.id) || !fieldPath(source.title)) throw Error('Map title and external ID fields.');
 const fields:FieldMap = {id:source.id,title:source.title};
 for (const field of fieldNames) {
  const path = source[field];
  if (path === undefined) continue;
  if (!fieldPath(path)) throw Error('Invalid field mapping.');
  fields[field] = path;
 }
 const {auth, mediaType, queryParameter, pageParameter, catalog, enabled, priority, refreshMinutes} = input;
 if (auth !== 'none' && auth !== 'bearer') throw Error('Choose an available authentication method.');
 if (mediaType !== undefined && mediaType !== 'movie' && mediaType !== 'tv') throw Error('Invalid default media type.');
 if (!mediaType && !fields.type) throw Error('Map a media type or set a default.');
 for (const name of [queryParameter,pageParameter]) {
  if (name !== undefined && (typeof name !== 'string' || !parameter.test(name) || blockedFields.has(name))) {
   throw Error('Invalid request parameter name.');
  }
 }
 if ((catalog !== undefined && typeof catalog !== 'boolean') || (catalog === false && !queryParameter)) {
  throw Error('Search-only providers require a search parameter.');
 }
 if ((enabled !== undefined && typeof enabled !== 'boolean') ||
     (priority !== undefined && (typeof priority !== 'number' || !Number.isSafeInteger(priority) || priority < 0 || priority > 1000))) {
  throw Error('Use a numeric provider priority from 0 to 1000.');
 }
 if (refreshMinutes !== undefined && (typeof refreshMinutes !== 'number' || !Number.isInteger(refreshMinutes) ||
     (refreshMinutes !== 0 && (refreshMinutes < 5 || refreshMinutes > 1440)))) {
  throw Error('Set refreshMinutes to 0 or a whole number from 5 to 1440.');
 }
 if (queryParameter && queryParameter === pageParameter) throw Error('Search and page parameters must be distinct.');
 const graphql = parseGraphQuery(input.graphql,catalog !== false,queryParameter as string | undefined,pageParameter as string | undefined);
 if (graphql && (format === 'xml' || !resultsPath.startsWith('data.'))) {
  throw Error('GraphQL responses use JSON and a results field path starting with data.');
 }

 // Explicit projection excludes stored secrets and executable configuration.
 return {version:1,id:input.id,name:input.name.trim(),origin,path,resultsPath,format,graphql,auth,mediaType,fields,catalog,enabled,priority,refreshMinutes,
  queryParameter:queryParameter as string | undefined,pageParameter:pageParameter as string | undefined};
}

/**
 * The caller must independently approve the exact origin and enforce network
 * policy before sending. Hostname syntax alone does not prove a public IP.
 */
export function buildManualMediaRequest(
 value: unknown,
 approvedOrigin: string,
 options: {query?:string;page?:number;bearerToken?:string} = {},
) {
 const provider = parseManualMediaProvider(value);
 if (provider.origin !== approvedOrigin) throw Error('Approve the exact provider origin first.');
 const url = new URL(provider.path,provider.origin);
 const headers = new Headers({Accept:provider.graphql ? 'application/graphql-response+json, application/json' :
  provider.format === 'xml' ? 'application/xml, text/xml' : 'application/json'});
 if (provider.auth === 'bearer') {
  if (!options.bearerToken || !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(options.bearerToken)) {
   throw Error('Enter a valid bearer token.');
  }
  headers.set('Authorization','Bearer ' + options.bearerToken);
 }
 if (provider.catalog === false && options.query === undefined) throw Error('Enter a provider search query.');
 const variables = provider.graphql ? {...provider.graphql.variables} : undefined;
 if (options.query !== undefined) {
  const query = options.query.trim();
  if (!provider.queryParameter || !query || query.length > 160) throw Error('Invalid or unsupported provider search.');
  if (variables) variables[provider.queryParameter] = query;
  else url.searchParams.set(provider.queryParameter,query);
 }
 if (options.page !== undefined) {
  if (!provider.pageParameter || !Number.isSafeInteger(options.page) || options.page < 1 || options.page > 1000) {
   throw Error('Invalid or unsupported provider page.');
  }
  if (variables) variables[provider.pageParameter] = options.page;
  else url.searchParams.set(provider.pageParameter,String(options.page));
 }
 const transport = {headers,redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'} as const;
 if (provider.graphql) {
  headers.set('Content-Type','application/json');
  return new Request(url,{
   ...transport,method:'POST',body:JSON.stringify({
    operationName:provider.graphql.operationName,query:provider.graphql.query,variables,
   }),
  });
 }
 return new Request(url,{...transport,method:'GET'});
}

function string(value: unknown, limit: number) {
 return typeof value === 'string' ? value.trim().slice(0,limit) || undefined : undefined;
}

export function normalizeManualMedia(value: unknown, payload: unknown) {
 const provider = parseManualMediaProvider(value);
 const results = read(payload,provider.resultsPath);
 if (!Array.isArray(results)) throw Error('The configured results field must contain an array.');
 const items = new Map<string,ProviderMedia>();
 for (const entry of results.slice(0,maxResults)) {
  if (!record(entry)) continue;
  const get = (key: keyof FieldMap) => {
   const field = provider.fields[key];
   return field === undefined ? undefined : read(entry,field);
  };
  const rawId = get('id');
  const externalId = typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) :
   typeof rawId === 'string' && rawId.length <= 120 ? rawId.trim() : '';
  const title = string(get('title'),240);
  const rawType = get('type') ?? provider.mediaType;
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(externalId) || !title || (rawType !== 'movie' && rawType !== 'tv')) continue;
  const key = [provider.id,rawType,externalId].join(':');
  if (items.has(key)) continue;
  const releaseDate = string(get('releaseDate'),10);
  const rawPoster = get('poster');
  const poster = typeof rawPoster === 'string' && rawPoster.length <= 2048 ? URL.parse(rawPoster) : null;
  const imdbClaim = get('imdbId');
  const imdbId = typeof imdbClaim === 'string' && /^tt[0-9]{7,12}$/.test(imdbClaim) ? imdbClaim : undefined;
  const rawPlayback = get('playback');
  const mediaUrl = typeof rawPlayback === 'string' && rawPlayback.length <= 4096 ? URL.parse(rawPlayback,provider.origin) : null;
  const playback = mediaUrl?.origin === provider.origin && !mediaUrl.username && !mediaUrl.password &&
   /\.(?:mp4|m4v|mov|webm|ogv|m3u8|mpd)$/i.test(mediaUrl.pathname) ? mediaUrl.href : undefined;
  items.set(key,{key,providerId:provider.id,externalId,type:rawType,title,description:string(get('description'),3000),
   releaseDate:releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate) ? releaseDate : undefined,
   ...(playback ? {playback} : {}),...(imdbId ? {imdbId} : {}),
   poster:poster?.protocol === 'https:' && !poster.username && !poster.password ? poster.href : undefined});
 }
 return {items:[...items.values()], truncated:results.length > maxResults};
}
