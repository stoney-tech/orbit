"""Cached TorBox playback; no credential or download URL is logged."""
import json, re, uuid
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

BASE = 'https://api.torbox.app/v1/api/torrents/'
VIDEO = ('.mp4', '.mkv', '.m4v', '.webm', '.avi', '.mov')

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def urlopen(request, *, timeout):
    # Keep provider credentials on the original request, even for relative redirects.
    return build_opener(NoRedirect()).open(request, timeout=timeout)


def api(token, endpoint, *, query=None, body=None, content_type=None):
    headers = {'Authorization': 'Bearer ' + token, 'Accept': 'application/json', 'User-Agent': 'OrbitMedia/1.0'}
    if content_type: headers['Content-Type'] = content_type
    url = BASE + endpoint + (('?' + urlencode(query)) if query else '')
    try:
        response = urlopen(Request(url, data=body, headers=headers), timeout=7)
    except HTTPError as error:
        # Only signing can return a redirect as data. sign_file validates the URL.
        location = error.headers.get('Location') if error.headers else None
        error.close()
        if endpoint == 'requestdl' and error.code in (302, 303, 307, 308) and location:
            return location
        raise
    with response:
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

class FlaggedUnavailable(RuntimeError):
    def __init__(self):
        super().__init__('TorBox flagged this download or file. It is unavailable.')


class InvalidSafetyFlag(RuntimeError):
    def __init__(self):
        super().__init__('Video unavailable. TorBox returned an invalid safety flag.')


def blocked(flag):
    # Absent/null means unscanned. Numeric zero is not the boolean False.
    return flag is not None and flag is not False


def blocked_ids(files):
    # Membership blocks the ID. Only an explicit true row supports a positive report.
    denied = {}
    for file in files:
        if isinstance(file, dict) and blocked(file.get('infected')):
            key = str(file.get('id'))
            denied[key] = denied.get(key, False) or file['infected'] is True
    return denied


def safety_error(positive):
    return FlaggedUnavailable() if positive else InvalidSafetyFlag()


def myitem(token, torrent_id):
    try:
        item = api(token, 'myitem', query={'id': torrent_id, 'files': 'true', 'bypass_cache': 'true'})
    except HTTPError as error:
        error.close()
        if error.code == 404: return None
        if error.code in (401, 403): raise RuntimeError('TorBox rejected the credentials.') from None
        raise RuntimeError('TorBox is unavailable.') from None
    except OSError:
        raise RuntimeError('Could not reach TorBox.') from None
    except ValueError:
        raise RuntimeError('TorBox returned an invalid item.') from None
    if item is not None and (not isinstance(item, dict) or str(item.get('id')) != str(torrent_id)):
        raise RuntimeError('TorBox returned an invalid item.')
    if item is not None and blocked(item.get('is_infected')):
        raise safety_error(item['is_infected'] is True)
    return item


def check_terminal(item):
    state = str(item.get('download_state') or '').strip().casefold()
    if state in ('error', 'failed', 'dead', 'missingfiles'):
        raise RuntimeError('TorBox could not download this release.')


def cached_ready(item):
    if item is None:
        return False
    check_terminal(item)
    return (item.get('download_finished') is True and item.get('download_present') is True
            and not item.get('airlocked'))


def recheck_selection(token, torrent_id, selected, *, whole_download=False):
    item = myitem(token, torrent_id)
    files = (item or {}).get('files') or []
    denied = blocked_ids(files)
    selected_id = str(selected['id'])
    if (whole_download and denied) or selected_id in denied:
        raise safety_error(any(denied.values()) if whole_download else denied[selected_id])
    if not cached_ready(item):
        raise RuntimeError('TorBox file is not available yet.')
    for file in files:
        if isinstance(file, dict) and file.get('id') == selected['id']:
            if not file.get('zipped') and (file.get('name') or file.get('short_name')) == (
                    selected.get('name') or selected.get('short_name')):
                return
    raise RuntimeError('TorBox file is not available yet.')


class NoMatchingFile(RuntimeError):
    pass


def sign_file(token, key, item, source, torrent_id, selected):
    url=api(token,'requestdl',query={'token':token,'torrent_id':torrent_id,'file_id':selected['id']})
    address=urlsplit(url) if isinstance(url,str) else None
    if address and address.scheme=='https' and address.hostname and not address.username and not address.password:
        return key,item,source,url

def resolve(token, batch, episode=None, cache=None, *, file_matches=None, deferred=None, whole_download=False):
    hashes=[key.removeprefix('urn:btih:') for key,_,_ in batch]
    cached=cached_hashes(token,hashes,cache)
    pending=False
    mismatched=False
    for key,item,source in batch:
        if key.removeprefix('urn:btih:') not in cached: continue
        try:
            body,kind=multipart({'magnet':item['magnet'],'add_only_if_cached':'true','allow_zip':'false','seed':'0'})
            created=api(token,'createtorrent',body=body,content_type=kind)
            torrent_id=created.get('torrent_id') if isinstance(created,dict) else None
            if torrent_id is None: continue
            torrent=myitem(token,torrent_id)
            entries = (torrent or {}).get('files') or []
            files=[f for f in entries if isinstance(f,dict) and str(f.get('name') or f.get('short_name') or '').lower().endswith(VIDEO) and f.get('id') is not None]
            denied = blocked_ids(entries)
            if denied and whole_download:
                raise safety_error(any(denied.values()))
            only_video = len(files) == 1
            files = [f for f in files if str(f['id']) not in denied]
            if denied and not files:
                raise safety_error(any(denied.values()))
            if not cached_ready(torrent) or torrent.get('files') is None:
                pending=True
                continue
            if file_matches is not None:
                scored = [(file_matches(f, torrent.get('name'), only_video), f) for f in files]
                best = max((score for score, _ in scored), default=0)
                if denied and not best:
                    raise safety_error(any(denied.values()))
                mismatched |= bool(files and not best)
                files = [f for score, f in scored if score and score == best]
                if deferred is not None and best == 1:
                    for f in files:
                        deferred[(torrent_id, f['id'])] = (key, item, source, torrent_id, f)
                    continue
            elif episode:
                pattern=re.compile(r'(?i)(?<!\d)s0*%de0*%d(?!\d)|(?<!\d)0*%dx0*%d(?!\d)'%(episode[0],episode[1],episode[0],episode[1]))
                files=[f for f in files if pattern.search(str(f.get('name') or f.get('short_name') or ''))]
            if not files:continue
            selected=max(files,key=lambda f:int(f.get('size') or 0))
            result = sign_file(token, key, item, source, torrent_id, selected)
            if result: return result
        except HTTPError as error:
            error.close()
            if error.code in (401, 403):
                raise RuntimeError('TorBox rejected the credentials.') from None
            raise RuntimeError('TorBox is unavailable.') from None
        except (OSError, ValueError, KeyError, TypeError):
            continue
    if pending: raise RuntimeError("TorBox file is not available yet.")
    if mismatched: raise NoMatchingFile('No matching releases were found.')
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
        torrent=myitem(token,torrent_id)
        if isinstance(torrent,dict):
            denied = blocked_ids(torrent.get('files') or [])
            if denied:
                raise safety_error(any(denied.values()))
            check_terminal(torrent)
            state=str(torrent.get('download_state') or '')[:60]
            try: pct=max(0,min(100,round(float(torrent.get('progress') or 0)*100)))
            except (TypeError,ValueError):pct=0
            progress('torbox-download',percent=pct,state=state)
            if torrent.get('download_finished') is True:
                progress('torbox-complete')
                return
        time.sleep(interval)
