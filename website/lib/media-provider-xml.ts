const maxElements = 8192;
const maxDepth = 24;
const maxResults = 101; // Retain one extra record so the existing result cap reports truncation.
const component = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const reserved = new Set(['constructor','prototype','__proto__','attributes','parsererror']);

function safeName(name:string) {
 return component.test(name) && !reserved.has(name);
}

function object():Record<string,unknown> {
 return Object.create(null);
}

function project(element:Element):string|Record<string,unknown> {
 if (!element.children.length && !element.attributes.length) return element.textContent ?? '';
 const result = object();
 if (element.attributes.length) {
  const attributes = object();
  for (const attribute of element.attributes) attributes[attribute.name] = attribute.value;
  result.attributes = attributes;
  if (!element.children.length) result.text = element.textContent ?? '';
 }
 for (const child of element.children) {
  const childValue = project(child);
  const current = result[child.localName];
  if (current === undefined) result[child.localName] = childValue;
  else if (Array.isArray(current)) current.push(childValue);
  else result[child.localName] = [current,childValue];
 }
 return result;
}

/** Convert XML records to the existing plain-data mapping shape. No DOM node is rendered. */
export function projectProviderXml(source:string,resultsPath:string) {
 const parts = resultsPath.split('.');
 if (!parts.length || parts.length > 8 || !parts.every(safeName)) throw Error('Enter an XML results path relative to the root tag.');
 const declaration = source.match(/^\uFEFF?\s*<\?xml\s+[^?]*\?>/);
 const encoding = declaration?.[0].match(/\bencoding\s*=\s*(['"])([^'"]+)\1/i)?.[2];
 const markup = declaration ? source.slice(declaration[0].length) : source;
 if (encoding && !/^utf-8$/i.test(encoding)) throw Error('The provider XML must use UTF-8.');
 if (/<\?/.test(markup) || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(markup)) {
  throw Error('XML catalogue responses cannot contain document types, entity declarations or processing instructions.');
 }
 const parsed = new DOMParser().parseFromString(markup,'application/xml');
 const root = parsed.documentElement;
 if (!root || parsed.doctype || parsed.getElementsByTagName('parsererror').length) {
  throw Error('The provider returned malformed XML.');
 }
 // Validate all names and limit work before recursively projecting selected elements.
 const pending: {element:Element;depth:number}[] = [{element:root,depth:1}];
 let count = 0;
 while (pending.length) {
  const {element,depth} = pending.pop()!;
  if (++count > maxElements || depth > maxDepth || element.attributes.length > 48) {
   throw Error('The XML catalogue is too deeply nested or contains too many elements or attributes.');
  }
  if (element.namespaceURI || !safeName(element.localName) || [...element.attributes].some(attribute =>
   attribute.namespaceURI || !safeName(attribute.name))) {
   throw Error('XML catalogue element and attribute names must be simple, unqualified names.');
  }
  for (const child of element.children) pending.push({element:child,depth:depth + 1});
 }
 let container:Element = root;
 for (const part of parts.slice(0,-1)) {
  const matches = [...container.children].filter(child => child.localName === part);
  if (matches.length !== 1) throw Error('Each intermediate XML results path component must select one element.');
  container = matches[0];
 }
 const resultName = parts.at(-1);
 const records = [...container.children].filter(child => child.localName === resultName)
  .slice(0,maxResults).map(project);
 return parts.reduceRight<unknown>((nested,key) => Object.assign(object(),{[key]:nested}),records);
}
