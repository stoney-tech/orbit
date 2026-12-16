"""Cached TorBox playback; no credential or download URL is logged."""
import json, re, unicodedata, uuid
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

BASE = 'https://api.torbox.app/v1/api/torrents/'
VIDEO = ('.mp4', '.mkv', '.m4v', '.webm', '.avi', '.mov')

def api(token, endpoint, *, query=None, body=None, content_type=None):
    headers = {'Authorization': 'Bearer ' + token, 'Accept': 'application/json', 'User-Agent': 'OrbitMedia/1.0'}
    if content_type: headers['Content-Type'] = content_type
    url = BASE + endpoint + (('?' + urlencode(query)) if query else '')
    with urlopen(Request(url, data=body, headers=headers), timeout=7) as response:
        raw = response.read(4*1024*1024+1)
    if len(raw)>4*1024*1024: raise ValueError('TorBox response too large')
    obj = json.loads(raw)
    if obj.get('success') is False: raise ValueError('TorBox request failed')
    return obj.get('data')

def cached_hashes(token, hashes, cache=None):
    hashes=[h for h in hashes if re.fullmatch(r'[a-f0-9]{40}',h)]
    if not hashes:return set()
    cache_key=cache.key('torbox:'+token+':'+','.join(sorted(hashes))) if cache else None
    if cache_key:
        saved=cache.get('torbox-check',cache_key,30)
        if saved is not None:
            try:return set(json.loads(saved))
            except (TypeError,ValueError):pass
    payload=json.dumps({'hashes':hashes}).encode()
    data=api(token,'checkcached',query={'format':'list'},body=payload,content_type='application/json')
    if isinstance(data,dict):
        result={str(k).lower() for k,v in data.items() if v and (not isinstance(v,dict) or v.get('cached',True))}
    elif isinstance(data,list):
        result={str(v.get('hash','')).lower() for v in data if isinstance(v,dict) and v.get('cached',True)}
    else:result=set()
    if cache_key:cache.put('torbox-check',cache_key,json.dumps(sorted(result)).encode(),100)
    return result

def multipart(values):
    boundary='orbit'+uuid.uuid4().hex
    body=b''
    for key,value in values.items():
        body+=('--'+boundary+'\r\nContent-Disposition: form-data; name="'+key+'"\r\n\r\n'+str(value)+'\r\n').encode()
    return body+('--'+boundary+'--\r\n').encode(), 'multipart/form-data; boundary='+boundary

_YEAR=re.compile(r'^(?:18[7-9][0-9]|19[0-9]{2}|20[0-9]{2}|2100)$')
_TECHNICAL=re.compile(r'^(?:4k|[0-9]{3,4}[pi]|web|webrip|webdl|bluray|blu|brrip|bdrip|dvdrip|hdtv|remux|hevc|x26[45]|h26[45]|av1|hdr|hdr10|uhd|extended|unrated|uncut|remastered|directors|theatrical|imax)$')

def _words(value):
    value=unicodedata.normalize('NFKD',str(value or ''))
    value=''.join(c for c in value if not unicodedata.combining(c)).lower()
    words=re.findall(r'[^\W_]+',value)
    return words[1:] if len(words)>=3 and words[0] in ('the','a','an') else words

def _movie_identity(name,titles,year):
    # 2: title and agreeing year, 1: title without a year, -1: conflicting year, 0: another title.
    words=_words(re.sub(r'\.(?:mp4|mkv|m4v|webm|avi|mov)$','',str(name or '').rsplit('/',1)[-1],flags=re.I))
    for title in titles:
        target=_words(title)
        if not target or words[:len(target)]!=target:continue
        rest=words[len(target):]
        if rest and not (_YEAR.match(rest[0]) or _TECHNICAL.match(rest[0])):continue
        found=next((w for w in rest[:3] if _YEAR.match(w)),None)
        if found is None:return 1
        if year is None:return 1
        return 2 if int(found)==int(year) else -1
    return 0

def _movie_files(files,torrent_name,titles,year):
    # The title (and year when known) must agree before the largest video is chosen.
    folder=_movie_identity(torrent_name,titles,year)
    scored=[(f,_movie_identity(f.get('name') or f.get('short_name'),titles,year)) for f in files]
    if folder<0:return []
    if year is None:return [f for f,score in scored if score>0 or (folder>0 and len(files)==1)]
    return [f for f,score in scored if score==2 or (folder==2 and (score==1 or len(files)==1))]

def resolve(token, batch, episode=None, cache=None, titles=None, year=None):
    hashes=[key.removeprefix('urn:btih:') for key,_,_ in batch]
    cached=cached_hashes(token,hashes,cache)
    for key,item,source in batch:
        if key.removeprefix('urn:btih:') not in cached: continue
        try:
            body,kind=multipart({'magnet':item['magnet'],'add_only_if_cached':'true','allow_zip':'false','seed':'0'})
            created=api(token,'createtorrent',body=body,content_type=kind)
            torrent_id=created.get('torrent_id') if isinstance(created,dict) else None
            if torrent_id is None: continue
            torrent=api(token,'mylist',query={'id':torrent_id,'bypass_cache':'true'})
            if isinstance(torrent,list): torrent=next((x for x in torrent if str(x.get('id'))==str(torrent_id)),None)
            if not isinstance(torrent,dict):continue
            files=[f for f in torrent.get('files',[]) if isinstance(f,dict) and str(f.get('name') or f.get('short_name') or '').lower().endswith(VIDEO) and f.get('id') is not None]
            if episode:
                pattern=re.compile(r'(?i)(?<!\d)s0*%de0*%d(?!\d)|(?<!\d)0*%dx0*%d(?!\d)'%(episode[0],episode[1],episode[0],episode[1]))
                files=[f for f in files if pattern.search(str(f.get('name') or f.get('short_name') or ''))]
            elif titles:
                files=_movie_files(files,torrent.get('name'),[t for t in titles if t],year)
            if not files:continue
            selected=max(files,key=lambda f:int(f.get('size') or 0))
            url=api(token,'requestdl',query={'token':token,'torrent_id':torrent_id,'file_id':selected['id']})
            address=urlsplit(url) if isinstance(url,str) else None
            if address and address.scheme=='https' and address.hostname and not address.username and not address.password:
                return key,item,source,url
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return None

def queue(token, batch, progress, *, interval=5):
    """Queue one release on TorBox and report server-side progress."""
    import time
    if not batch: raise ValueError('No matching releases were found.')
    _,item,_=batch[0]
    body,kind=multipart({'magnet':item['magnet'],'allow_zip':'false','seed':'0'})
    created=api(token,'createtorrent',body=body,content_type=kind)
    torrent_id=created.get('torrent_id') if isinstance(created,dict) else None
    if torrent_id is None: raise ValueError('TorBox did not accept this release.')
    progress('torbox-queued')
    while True:
        torrent=api(token,'mylist',query={'id':torrent_id,'bypass_cache':'true'})
        if isinstance(torrent,list):torrent=next((x for x in torrent if str(x.get('id'))==str(torrent_id)),None)
        if isinstance(torrent,dict):
            state=str(torrent.get('download_state') or '')[:60]
            try: pct=max(0,min(100,round(float(torrent.get('progress') or 0)*100)))
            except (TypeError,ValueError):pct=0
            progress('torbox-download',percent=pct,state=state)
            if torrent.get('download_finished') is True:
                progress('torbox-complete')
                return
            if state.casefold() in ('error','failed','dead','missingfiles'):
                raise ValueError('TorBox could not download this release.')
        time.sleep(interval)
