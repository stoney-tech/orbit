#!/usr/bin/env python3
"""Stream a magnet's selected video through a temporary cache to mpv."""
import argparse
import re
import json
import signal
import ctypes
import sys
import importlib
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

VIDEO_SUFFIXES = {'.mp4', '.mkv', '.webm', '.avi', '.m4v', '.mov'}


def load_libtorrent():
    try:
        return importlib.import_module('libtorrent')
    except ModuleNotFoundError as error:
        if error.name != 'libtorrent':
            raise
        root = Path(__file__).resolve().parent / '.runtime/libtorrent/usr/lib'
        modules = root / 'python3/dist-packages'
        libraries = root / 'x86_64-linux-gnu'
        if not modules.is_dir():
            raise
        boost = libraries / f'libboost_python{sys.version_info.major}{sys.version_info.minor}.so.1.90.0'
        ctypes.CDLL(str(boost), mode=ctypes.RTLD_GLOBAL)
        ctypes.CDLL(str(libraries / 'libtorrent-rasterbar.so.2.0'), mode=ctypes.RTLD_GLOBAL)
        sys.path.insert(0, str(modules))
        return importlib.import_module('libtorrent')


def validate_magnet(value):
    parsed = urlsplit(value)
    topics = parse_qs(parsed.query).get('xt', [])
    if parsed.scheme != 'magnet' or not any(topic.startswith(('urn:btih:', 'urn:btmh:')) for topic in topics):
        raise ValueError('Supply a magnet link containing a BitTorrent info hash.')
    return value


def select_video(handle, folder, episode, auto_select):
    info = handle.torrent_file()
    files = info.files()
    candidates = [index for index in range(files.num_files())
                  if Path(files.file_path(index)).suffix.lower() in VIDEO_SUFFIXES
                  and files.file_size(index) > 0]
    if episode:
        pattern = re.compile(r'(?i)(?<!\d)s0*%de0*%d(?!\d)|(?<!\d)0*%dx0*%d(?!\d)' % (episode[0], episode[1], episode[0], episode[1]))
        candidates = [index for index in candidates if pattern.search(Path(files.file_path(index)).name)]
    if not candidates:
        raise RuntimeError('The torrent contains no supported video files.')
    for number, index in enumerate(candidates, 1):
        print(f'{number}. {Path(files.file_path(index)).name} '
              f'({files.file_size(index) / 1024**2:.0f} MiB)', file=sys.stderr)
    if auto_select:
        candidates.sort(key=lambda index: files.file_size(index), reverse=True)
    choice = input('Select video [1]: ').strip() if len(candidates) > 1 and not auto_select else '1'
    if choice and (not choice.isdecimal() or not 1 <= int(choice) <= len(candidates)):
        raise ValueError('Invalid video selection.')
    selected = candidates[int(choice or '1') - 1]
    relative = Path(files.file_path(selected))
    path = (Path(folder) / relative).resolve()
    if not path.is_relative_to(Path(folder).resolve()):
        raise RuntimeError('Unsafe torrent file path.')
    size = files.file_size(selected)
    offset = files.file_offset(selected)
    piece_size = info.piece_length()
    return path, size, offset, piece_size, selected


def candidate_resolution(releases, key):
    return next((item.get('resolution') for item_key, item, _ in (releases or []) if item_key == key), None)

def stream(magnet, upload_kib=32, timeout=120, *, auto_select=False, episode=None, serve_only=False, vpn_address=None, releases=None, cache=None, progress=None):
    validate_magnet(magnet)
    executable = shutil.which('mpv')
    if not executable:
        raise RuntimeError('Install mpv before using magnet playback.')
    try:
        lt = load_libtorrent()
    except (ImportError, OSError) as error:
        raise RuntimeError(
            'Install libtorrent for this Python interpreter. On supported Python versions, '
            'run python -m pip install libtorrent, or install the distribution python3-libtorrent package.'
        ) from error
    progress = progress or (lambda *args, **kwargs: None)
    stop = threading.Event()
    settings = {'enable_dht': True, 'enable_lsd': False, 'enable_upnp': False, 'enable_natpmp': False,
                'upload_rate_limit': upload_kib * 1024}
    if vpn_address:
        settings['listen_interfaces'] = vpn_address + ':0'
        settings['outgoing_interfaces'] = vpn_address
    session = lt.session(settings)
    handle = None
    server = None
    server_thread = None
    try:
        with tempfile.TemporaryDirectory(prefix='norbits-stream-') as temporary:
            pending = []
            for index, (key, candidate, source) in enumerate(releases or [('', {'magnet': magnet}, '')]):
                folder = Path(temporary) / str(index)
                folder.mkdir()
                params = lt.parse_magnet_uri(validate_magnet(candidate['magnet']))
                cache_key = cache.key(key) if cache and key else None
                raw = cache.get('torrent', cache_key, 7*86400) if cache_key else None
                if raw:
                    try:
                        stored = lt.torrent_info(lt.bdecode(raw))
                        wanted, actual = params.info_hashes, stored.info_hashes()
                        valid = ((not wanted.has_v1() or wanted.v1 == actual.v1) and
                                 (not wanted.has_v2() or wanted.v2 == actual.v2))
                        if valid:
                            params.ti = stored
                            progress('metadata-cache', hit=True)
                    except Exception:
                        pass
                params.save_path = str(folder)
                params.flags |= lt.torrent_flags.upload_mode
                probe = session.add_torrent(params)
                pending.append((probe, folder, key, source))
            started = time.monotonic()
            deadline = started + min(timeout, 15)
            hard_deadline = started + timeout
            last_bytes = {}
            layouts = {}
            progress('connecting', count=len(pending))
            while pending and time.monotonic() < deadline:
                for entry in pending.copy():
                    probe, folder, key, source = entry
                    state = probe.status()
                    previous = last_bytes.get(folder, 0)
                    if state.total_download - previous >= 16384:
                        last_bytes[folder] = state.total_download
                        deadline = min(hard_deadline, max(deadline, time.monotonic()+10))
                    if not state.has_metadata:
                        continue
                    if folder not in layouts:
                        try:
                            layouts[folder] = select_video(probe, folder, episode, auto_select)
                        except RuntimeError:
                            if not releases:
                                raise
                            session.remove_torrent(probe)
                            pending.remove(entry)
                            continue
                        path, size, offset, piece_size, selected = layouts[folder]
                        info = probe.torrent_file()
                        if cache and key:
                            try:
                                cache.put('torrent', cache.key(key), lt.bencode(lt.create_torrent(info).generate()), 256)
                            except Exception:
                                pass
                        priorities = [0] * info.files().num_files()
                        priorities[selected] = 4
                        probe.prioritize_files(priorities)
                        probe.set_sequential_download(True)
                        probe.set_download_limit(1024*1024)
                        first = offset // piece_size
                        last = (offset + size - 1) // piece_size
                        probe.unset_flags(lt.torrent_flags.upload_mode)
                        probe.set_piece_deadline(first, 0)
                        if path.suffix.lower() in {'.mp4', '.m4v', '.mov'} and last != first:
                            probe.set_piece_deadline(last, 1000)
                        progress('metadata', source=source)
                    path, size, offset, piece_size, selected = layouts[folder]
                    if probe.have_piece(offset // piece_size):
                        handle = probe
                        probe.set_download_limit(0)
                        if releases:
                            print(json.dumps({'release': key, 'source': source, 'resolution': candidate_resolution(releases, key), 'probeSeconds': round(time.monotonic()-started,3), 'downloadKiBps': round(probe.status().download_rate/1024,1), 'peers': probe.status().num_peers}), flush=True)
                        break
                if handle is not None:
                    break
                time.sleep(0.2)
            if handle is None:
                if releases:
                    for key, _, source in releases:
                        print(json.dumps({'release': key, 'source': source, 'failed': True}), flush=True)
                raise RuntimeError('No candidate delivered the opening video piece before the timeout.')
            for probe, *_ in pending:
                if probe != handle:
                    session.remove_torrent(probe)

            piece_lock = threading.Lock()

            class Handler(BaseHTTPRequestHandler):
                def do_HEAD(self):
                    self.serve_video(head=True)

                def do_GET(self):
                    self.serve_video(head=False)

                def serve_video(self, head):
                    if self.path != '/video':
                        self.send_error(404)
                        return
                    start, end = 0, size - 1
                    requested = self.headers.get('Range')
                    try:
                        if requested:
                            unit, value = requested.split('=', 1)
                            first, last = value.split('-', 1)
                            if unit != 'bytes' or ',' in value:
                                raise ValueError()
                            if first:
                                start = int(first)
                                end = min(int(last), size - 1) if last else size - 1
                            else:
                                start = max(0, size - int(last))
                            if start < 0 or start > end or start >= size:
                                raise ValueError()
                    except ValueError:
                        self.send_response(416)
                        self.send_header('Content-Range', f'bytes */{size}')
                        self.end_headers()
                        return
                    self.send_response(206 if requested else 200)
                    self.send_header('Accept-Ranges', 'bytes')
                    self.send_header('Content-Type', 'application/octet-stream')
                    self.send_header('Content-Length', str(end - start + 1))
                    if requested:
                        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
                    self.end_headers()
                    if head:
                        return
                    position = start
                    try:
                        while position <= end and not stop.is_set():
                            piece = (offset + position) // piece_size
                            handle.set_piece_deadline(piece, 0)
                            wait_until = time.monotonic() + timeout
                            while not handle.have_piece(piece):
                                if stop.wait(0.1) or time.monotonic() >= wait_until:
                                    return
                            length = min(end - position + 1,
                                         piece_size - (offset + position) % piece_size, 256 * 1024)
                            # Read verified bytes from libtorrent. Sparse files can return
                            # zeros while a completed piece is still waiting for disk flush.
                            with piece_lock:
                                session.pop_alerts()
                                handle.read_piece(piece)
                                data = None
                                while data is None and not stop.is_set():
                                    for alert in session.pop_alerts():
                                        if isinstance(alert, lt.read_piece_alert) and alert.piece == piece:
                                            if alert.error.value():
                                                return
                                            start_in_piece = (offset + position) % piece_size
                                            data = bytes(alert.buffer)[start_in_piece:start_in_piece + length]
                                    if time.monotonic() >= wait_until:
                                        return
                                    if data is None:
                                        stop.wait(0.02)
                                if data is None or len(data) != length:
                                    return
                            if stop.is_set():
                                return
                            self.wfile.write(data)
                            position += len(data)
                    except (BrokenPipeError, ConnectionResetError):
                        return

                def log_message(self, *_):
                    pass

            server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
            server.daemon_threads = True
            server_thread = threading.Thread(target=server.serve_forever, daemon=True)
            server_thread.start()
            try:
                if serve_only:
                    print(json.dumps({'url': f'http://127.0.0.1:{server.server_port}/video'}), flush=True)
                    while True:
                        time.sleep(1)
                subprocess.run([executable, '--force-window=yes', '--fullscreen',
                                '--cache=yes', '--demuxer-readahead-secs=30',
                                f'http://127.0.0.1:{server.server_port}/video'], check=True)
            finally:
                stop.set()
                server.shutdown()
                server.server_close()
                server_thread.join()
                session.pause()
                session.remove_torrent(handle)
                handle = None
                # Destroy the session before removing its temporary storage.
                session = None
    finally:
        stop.set()
        if session is not None:
            session.pause()
            if handle is not None:
                session.remove_torrent(handle)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('magnet')
    parser.add_argument('--upload-kib', type=int, default=32, help='Upload limit in KiB/s, minimum 1')
    parser.add_argument('--timeout', type=int, default=120, help='Peer and piece timeout in seconds')
    args = parser.parse_args()
    if args.upload_kib < 1 or args.timeout < 1:
        parser.error('Upload limit and timeout must be positive.')
    try:
        stream(args.magnet, args.upload_kib, args.timeout)
    except (RuntimeError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'{error}\n')
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
