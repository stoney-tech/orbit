import type {ManualMediaProvider} from './manual-media-provider';

type ObjectValue = Record<string, unknown>;
type MediaType = NonNullable<ManualMediaProvider['mediaType']>;
export const MAX_MEDIA_SPECIFICATION_BYTES = 256_000;
const safePart = /^[a-z][a-z0-9_-]{0,39}$/i;
const safeRoute = /^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/i;

function obj(value: unknown): ObjectValue {
 return value && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : {};
}

function own(value: unknown, key: string) {
 return Object.getOwnPropertyDescriptor(obj(value), key)?.value as unknown;
}

export function parsePublicSpecificationUrl(input: string): URL {
 const address = input.trim();
 const url = address.length <= 2048 && /^https:\/\/[a-z0-9.-]+(?:\/[^?#\\\s]*)?$/i.test(address)
  ? URL.parse(address) : null;
 if (!url || !/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
     /\.(?:localhost|local|internal|test|invalid|example|onion|lan|home|arpa)$/i.test(url.hostname)) {
  throw Error('Enter a public HTTPS specification URL without credentials, a port, a query, or a fragment.');
 }
 return url;
}

/** Load one public documentation URL directly from the browser. */
export async function fetchPublicMediaSpecification(input: string, cancellation?: AbortSignal): Promise<string> {
 if (typeof window === 'undefined') throw Error('Specification requests run in the browser.');
 const url = parsePublicSpecificationUrl(input);
 if (url.origin === window.location.origin) throw Error('Use an external documentation origin.');
 const timeout = AbortSignal.timeout(8000);
 const signal = cancellation ? AbortSignal.any([timeout,cancellation]) : timeout;
 let response: Response;
 try {
  response = await fetch(url, {signal, method:'GET', mode:'cors', credentials:'omit', redirect:'error',
   referrerPolicy:'no-referrer', cache:'no-store', headers:{Accept:'application/json'}});
 } catch {
  if (signal.aborted) throw Error(timeout.aborted ? 'The specification request timed out.' : 'The specification request was cancelled.');
  throw Error('Could not load the specification. Check the URL and the documentation server’s CORS settings.');
 }
 if (!response.ok || !response.body || !/^application\/(?:json|[^;\s]+\+json)(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
  await response.body?.cancel();
  if (!response.ok) throw Error('The documentation server returned HTTP ' + response.status + '.');
  throw Error('The documentation server must return JSON.');
 }
 if (Number(response.headers.get('Content-Length')) > MAX_MEDIA_SPECIFICATION_BYTES) {
  await response.body.cancel();
  throw Error('Keep the API specification under 256,000 bytes.');
 }
 const reader = response.body.getReader();
 const decoder = new TextDecoder();
 let size = 0;
 let text = '';
 try {
  while (true) {
   const {done,value} = await reader.read();
   if (done) break;
   size += value.byteLength;
   if (size > MAX_MEDIA_SPECIFICATION_BYTES) {
    await reader.cancel();
    throw Error('Keep the API specification under 256,000 bytes.');
   }
   text += decoder.decode(value,{stream:true});
  }
  return text + decoder.decode();
 } catch (error) {
  if (signal.aborted) throw Error(timeout.aborted ? 'The specification request timed out.' : 'The specification request was cancelled.');
  throw error;
 } finally {
  reader.releaseLock();
 }
}

export function discoverManualMediaProviders(input: string, mediaType?: MediaType): ManualMediaProvider[] {
 if (input.length > MAX_MEDIA_SPECIFICATION_BYTES || new TextEncoder().encode(input).byteLength > MAX_MEDIA_SPECIFICATION_BYTES) {
  throw Error('Keep the API specification under 256,000 bytes.');
 }
 const document = obj(JSON.parse(input));
 const swagger = document.swagger === '2.0';
 if (!swagger && !(typeof document.openapi === 'string' && /^3\.[01]\.\d+$/.test(document.openapi))) {
  throw Error('Paste an OpenAPI 3.0, OpenAPI 3.1 or Swagger 2.0 JSON specification.');
 }
 function resolve(value: unknown): ObjectValue {
  const visited = new Set<string>();
  let current = obj(value);
  while (own(current, '$ref') !== undefined) {
   const ref = own(current, '$ref');
   if (typeof ref !== 'string' || !/^#\/(?:components|definitions|parameters|responses)\//.test(ref) ||
       ref.length > 250 || visited.has(ref) || visited.size >= 6 || Object.keys(current).length !== 1) return {};
   visited.add(ref);
   current = obj(ref.slice(2).split('/').reduce<unknown>((entry, segment) =>
    own(entry, segment.replace(/~1/g, '/').replace(/~0/g, '~')), document));
  }
  return current;
 }
 let inspected = 0;
 function mappings(value: unknown, path = ''): Pick<ManualMediaProvider, 'fields' | 'resultsPath'>[] {
  if (++inspected > 1500 || path.split('.').length > 5) return [];
  const schema = resolve(value);
  if ('oneOf' in schema || 'allOf' in schema || 'anyOf' in schema) return [];
  if (schema.type === 'object') {
   return Object.entries(obj(schema.properties)).slice(0, 50).flatMap(([key, child]) =>
    safePart.test(key) && !['constructor', 'prototype'].includes(key) ? mappings(child, path ? path + '.' + key : key) : []);
  }
  if (schema.type !== 'array') return [];
  const item = resolve(schema.items);
  if (item.type !== 'object' || 'oneOf' in item || 'allOf' in item || 'anyOf' in item) return [];
  const field = (name: string) => resolve(own(item.properties, name));
  const id = ['id', 'mediaId'].find(name => ['string', 'integer'].includes(String(field(name).type)));
  const title = ['title', 'name'].find(name => field(name).type === 'string');
  const declared = field('type').enum;
  const mappedType = field('type').type === 'string' && Array.isArray(declared) && declared.length > 0 &&
   declared.every(type => type === 'movie' || type === 'tv');
  if (!id || !title || (!mappedType && !mediaType)) return [];
  const fields: ManualMediaProvider['fields'] = {id, title};
  if (mappedType) fields.type = 'type';
  for (const key of ['description', 'releaseDate', 'poster'] as const) {
   if (field(key).type === 'string') fields[key] = key;
  }
  return [{resultsPath:path, fields}];
 }
 const securitySchemes = swagger ? document.securityDefinitions : obj(document.components).securitySchemes;
 const profiles: ManualMediaProvider[] = [];
 for (const [route, rawPath] of Object.entries(obj(document.paths)).slice(0, 120)) {
  const path = obj(rawPath);
  const operation = obj(path.get);
  if (profiles.length >= 10) break;
  if (!safeRoute.test(route) || !path.get || path.$ref || !Object.keys(operation).length) continue;
  const security = operation.security ?? document.security ?? [];
  if (!Array.isArray(security)) continue;
  let auth: ManualMediaProvider['auth'] = 'none';
  if (security.length && !security.some(entry => entry && typeof entry === 'object' && !Array.isArray(entry) && !Object.keys(entry).length)) {
   if (!security.some(entry => {
    const keys = Object.keys(obj(entry));
    const scheme = resolve(own(securitySchemes, keys[0]));
    return keys.length === 1 && scheme.type === 'http' && String(scheme.scheme).toLowerCase() === 'bearer';
   })) continue;
   auth = 'bearer';
  }
  const servers = operation.servers ?? path.servers ?? document.servers;
  const schemes = operation.schemes ?? document.schemes;
  const server = swagger
   ? (Array.isArray(schemes) && schemes.includes('https') && typeof document.host === 'string'
       ? 'https://' + document.host + (typeof document.basePath === 'string' ? document.basePath : '') : undefined)
   : Array.isArray(servers) ? obj(servers[0]).url : undefined;
  if (typeof server !== 'string' || !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9_/-]*)?$/i.test(server)) continue;
  const url = URL.parse(server);
  if (!url || !/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
      /\.(?:localhost|local|internal|test|invalid|example)$/i.test(url.hostname)) continue;
  const endpoint = url.pathname.replace(/\/$/, '') + route;
  if (!safeRoute.test(endpoint) || endpoint.length > 500) continue;
  const parameters = new Map<string, ObjectValue>();
  let invalidParameters = false;
  for (const list of [path.parameters, operation.parameters]) {
   if (list === undefined) continue;
   if (!Array.isArray(list) || list.length > 50) {invalidParameters = true;break;}
   for (const rawParameter of list) {
    const parameter = resolve(rawParameter);
    if (typeof parameter.name !== 'string' || typeof parameter.in !== 'string') {invalidParameters = true;break;}
    parameters.set(parameter.in + '/' + parameter.name, parameter);
   }
  }
  if (invalidParameters) continue;
  const params = [...parameters.values()];
  const query = params.find(parameter => parameter.in === 'query' && ['q', 'query', 'search'].includes(String(parameter.name)) &&
   (swagger ? parameter.type : resolve(parameter.schema).type) === 'string');
  const page = params.find(parameter => parameter.in === 'query' && parameter.name === 'page' &&
   (swagger ? parameter.type : resolve(parameter.schema).type) === 'integer');
  if (params.some(parameter => parameter.required === true && parameter !== query) || operation.requestBody) continue;
  const response = resolve(own(operation.responses, '200'));
  const produces = operation.produces ?? document.produces;
  const schema = swagger
   ? Array.isArray(produces) && produces.includes('application/json') ? response.schema : undefined
   : obj(own(response.content, 'application/json')).schema;
  inspected = 0;
  const mapped = mappings(schema);
  if (mapped.length !== 1 || inspected > 1500) continue;
  let hash = 2166136261;
  for (const char of url.origin + endpoint) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  profiles.push({
   version:1, id:'api-' + (hash >>> 0).toString(36), name:(url.hostname + ' ' + endpoint).slice(0, 120),
   origin:url.origin, path:endpoint, auth, ...mapped[0],
   ...(mapped[0].fields.type ? {} : {mediaType}),
   ...(query ? {queryParameter:String(query.name)} : {}),
   ...(page ? {pageParameter:'page'} : {}),
   ...(query?.required === true ? {catalog:false} : {}),
  });
 }
 if (!profiles.length) throw Error('No supported HTTPS GET endpoints with an unambiguous JSON media array were found. Choose a media type if the specification omits it, or enter a manual mapping.');
 return profiles;
}
