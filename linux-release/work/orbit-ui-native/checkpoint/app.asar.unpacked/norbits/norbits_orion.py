"""Orion secondary release search. Credentials only travel in an HTTPS POST body."""
import json,re
from urllib.parse import urlencode,parse_qsl,urlsplit
from urllib.request import Request
from norbits_torbox import urlopen
from norbits_torrent_search import rank_release

class OrionError(Exception):pass

def search(credentials, request):
    if not isinstance(credentials,dict):return []
    app,user,token=(credentials.get(k,'') for k in ('appKey','userKey','token'))
    if not token and not (app and user):return []
    imdb=str(request.get('imdbId') or '')
    if not re.fullmatch(r'tt\d{7,12}',imdb):raise OrionError('An IMDb ID is required for Orion search.')
    season,episode=int(request.get('season') or 0),int(request.get('episode') or 0)
    payload={'mode':'stream','action':'retrieve','type':'show' if episode else 'movie',
             'idimdb':imdb[2:],'limitcount':20}
    if episode:payload.update(numberseason=season,numberepisode=episode)
    if token:payload['token']=token
    else:payload.update(keyapp=app,keyuser=user)
    req=Request('https://api.orionoid.com',data=urlencode(payload).encode(),headers={'User-Agent':'OrbitMedia/1.0','Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'})
    try:
        with urlopen(req,timeout=12) as response:raw=response.read(4*1024*1024+1)
        if len(raw)>4*1024*1024:raise OrionError('Orion response was too large.')
        obj=json.loads(raw)
    except (OSError,ValueError) as e:raise OrionError('Orion search is unavailable.') from e
    result=obj.get('result') or {}
    if result.get('status')!='success':raise OrionError('Orion rejected the search. Check the app and user keys or account limits.')
    data=obj.get('data') or {}; streams=data.get('streams') or []
    if not isinstance(streams,list):raise OrionError('Orion returned an invalid search result.')
    excluded=set(request.get('excluded') or []);found={}
    for entry in streams[:20]:
        if not isinstance(entry,dict):continue
        kind=(entry.get('stream') or {}).get('type')
        if kind and kind!='torrent':continue
        file=entry.get('file') or {};links=entry.get('links') or []
        if not isinstance(file,dict) or not isinstance(links,list):continue
        magnet=next((v for v in links if isinstance(v,str) and v.startswith('magnet:?')),None)
        raw_hash=str(file.get('hash') or '').lower()
        if magnet:
            raw_hash=next((v[9:].lower() for k,v in parse_qsl(urlsplit(magnet).query) if k=='xt' and v.lower().startswith('urn:btih:')),'')
        if not re.fullmatch(r'[a-f0-9]{40}',raw_hash):continue
        key='urn:btih:'+raw_hash
        if key in excluded:continue
        if not magnet:magnet='magnet:?'+urlencode({'xt':key})
        name=str(file.get('name') or file.get('filename') or '')[:500]
        video=entry.get('video') or {};quality=str(video.get('quality') or '') if isinstance(video,dict) else ''
        if not name:name=' '.join(str(x) for x in (request['title'],request.get('year') or '',quality.replace('hd','')))
        stream=entry.get('stream') or {}
        item=rank_release({'title':name,'magnet':magnet,'size_bytes':file.get('size') or 0,'seeders':stream.get('seeds'), 'peers':0})
        if item['poor_source']:continue
        found.setdefault(key,(key,item,'Orion'))
    return sorted(found.values(),key=lambda x:x[1]['rank'],reverse=True)
