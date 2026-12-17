const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {playbackLookup,torBoxPlaybackMatch} = require('./connector-video-match.cjs');

const run=promisify(execFile);
const episodeMarker=/(?<![\p{L}\p{N}])(?:s\d{1,3}[ ._-]*e\d{1,4}|\d{1,3}x\d{1,4})(?![\p{L}\p{N}])/iu;
const rangeSuffix=/^[ ._]*(?:(?:[-+,&~–—][ ._-]*|to[ ._-]+|[ ._]+)e(?:p(?:isode)?)?[ ._-]*\d{1,4}|(?:[-+,&~–—][ ._-]*|to[ ._-]+)\d{1,3})(?![\p{L}\p{N}])/iu;
const packMarker=/(?<![\p{L}\p{N}])(?:complete|pack|batch)(?![\p{L}\p{N}])/iu;
const validQuality=/^(?:360|480|720|1080|1440|2160)p$/;

// Run only the read-only native indexer request and matcher. The native Play
// resolver is deliberately not called because it can add even cached items.
const searchProgram=String.raw`
import json, os, re, sys
from urllib.error import HTTPError, URLError
from xml.etree import ElementTree
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

sys.path.insert(0, sys.argv[1])
import norbits_torrent_search as indexer
from orbit_torrent import eligible

# Validate the envelope in this isolated search process. The indexer otherwise
# treats a well-formed HTML error page as a feed with no matching items.
class SearchFeed:
    @staticmethod
    def fromstring(raw):
        root = ElementTree.fromstring(raw)
        if root.tag != 'rss' or root.find('channel') is None:
            raise ValueError()
        return root

def offers():
    lookup = json.loads(sys.stdin.buffer.read(4096))
    settings = indexer.indexer_config()
    endpoint = (os.environ.get('NORBITS_PIRATEBAY_TORZNAB_URL') or
                os.environ.get('NORBITS_TORZNAB_URL') or settings.get('url', ''))
    key = os.environ.get('NORBITS_TORZNAB_KEY', settings.get('api_key', ''))
    if not endpoint:
        return {'error': 'source-configuration'}
    address = urlsplit(endpoint)
    if not address.hostname or address.username or address.password:
        return {'error': 'source-configuration'}
    if address.scheme != 'https' and (address.scheme != 'http' or address.hostname not in ('127.0.0.1', '::1', 'localhost')):
        return {'error': 'source-configuration'}

    # Request the exact configured origin and never forward the key on redirects.
    indexer.urlopen = build_opener(ProxyHandler({}), NoRedirect()).open
    indexer.ElementTree = SearchFeed
    indexer.MAX_RESPONSE = 2 * 1024 * 1024
    year, season, episode = (lookup.get(field) or 0 for field in ('year', 'season', 'episode'))
    for title in dict.fromkeys(value for value in (lookup['title'], lookup.get('originalTitle')) if value):
        query = title + (f' S{season:02d}E{episode:02d}' if episode else '')
        items = indexer.search(endpoint, key, query, title_query=title)
        found = []
        for info, item in eligible(items, set(), year, bool(episode), title, season, episode)[:40]:
            if not re.fullmatch(r'urn:btih:[a-f0-9]{40}', info):
                continue
            name = item['title']
            if not name or len(name) > 300:
                continue
            while True:
                decoded = unquote(name)
                if decoded == name:
                    break
                name = decoded
            if not name.isprintable() or '/' in name or '\\' in name or (key and key in name):
                continue
            item_quality = item.get('resolution')
            result = {'hash': info[9:], 'name': name}
            if item_quality in (360, 480, 720, 1080, 1440, 2160):
                result['quality'] = str(item_quality) + 'p'
            found.append(result)
        if found:
            return found
    return []

try:
    result = offers()
except HTTPError as error:
    if 300 <= error.code < 400:
        result = []  # Redirects remain blocked.
    else:
        result = {'error': 'source-auth' if error.code in (401, 403) else 'source'}
except (TimeoutError, URLError) as error:
    result = {'error': 'source-timeout' if isinstance(getattr(error, 'reason', error), TimeoutError) else 'source'}
except (ElementTree.ParseError, ValueError, TypeError, KeyError):
    result = {'error': 'source-malformed'}
except Exception:
    result = {'error': 'source'}
# Never forward exception text, response bodies or request URLs.
print(json.dumps(result))
`;

function exactSourceCandidates(entries,lookup) {
  if (!Array.isArray(entries) || !lookup) return [];
  const results=new Map();
  for (const candidate of entries) {
    const {hash,name,quality}=candidate ?? {};
    if (typeof hash!=='string' || !/^[a-f0-9]{40}$/.test(hash) ||
        typeof name!=='string' || !name.trim() || name.length>300 ||
        /[\\/\p{Cc}\p{Cf}]|(?:magnet|https?):/iu.test(name) ||
        !torBoxPlaybackMatch(name,'',lookup)) continue;
    if (lookup.episode!==undefined) {
      const marker=episodeMarker.exec(name);
      if (!marker) continue;
      const after=name.slice(marker.index+marker[0].length);
      if (rangeSuffix.test(after) || packMarker.test(after)) continue;
    }
    if (!results.has(hash)) results.set(hash,{hash,name,...(typeof quality==='string' && validQuality.test(quality)?{quality}:{})});
    if (results.size===3) break;
  }
  return [...results.values()];
}

class SourceSearchError extends Error {
  constructor(reason) {
    super(reason);
    this.reason=reason;
  }
}

async function configuredSourceOffers(value,requestSignal,{env=process.env}={}) {
  const lookup=playbackLookup(value);
  if (!lookup) return [];
  const timeout=AbortSignal.timeout(10_000);
  const signal=requestSignal ? AbortSignal.any([requestSignal,timeout]) : timeout;
  if (signal.aborted) return [];
  try {
    const native=process.resourcesPath ? path.join(process.resourcesPath,'app.asar.unpacked','norbits') : path.join(__dirname,'norbits');
    const query=run('/usr/bin/python3',['-I','-B','-c',searchProgram,native],
      {env,signal,maxBuffer:32*1024,killSignal:'SIGKILL'});
    query.child.stdin.on('error',()=>{});
    query.child.stdin.end(JSON.stringify(lookup));
    const {stdout}=await query;
    const result=JSON.parse(stdout);
    if (Array.isArray(result)) return exactSourceCandidates(result,lookup);
    const reason=['source-auth','source-malformed','source-timeout','source-configuration','source'].includes(result?.error)
      ? result.error : 'source-malformed';
    throw new SourceSearchError(reason);
  } catch (error) {
    if (requestSignal?.aborted) return [];
    if (timeout.aborted) throw new SourceSearchError('source-timeout');
    if (error instanceof SourceSearchError) throw error;
    throw new SourceSearchError(error instanceof SyntaxError?'source-malformed':'source');
  }
}

module.exports={configuredSourceOffers,exactSourceCandidates,SourceSearchError};
