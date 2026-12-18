"""Read bounded JSON lines and write length-prefixed JSON replies."""
import http.client
import json
import socket
import ssl
import struct
import sys
import time
from urllib.error import URLError

import norbits_torbox

MAX_INPUT = 32 * 1024
MAX_OUTPUT = norbits_torbox.MAX_RESPONSE + 32 * 1024
network_handle = None


def bind_network(handle):
    # The scheduled Android download must sign its URL on the same network as its data transfer.
    from ctypes import CDLL, c_int, c_uint64

    bind = CDLL('libandroid.so').android_setprocnetwork
    bind.argtypes = [c_uint64]
    bind.restype = c_int
    if bind(handle) != 0:
        raise OSError('Android network is unavailable')


def run(value):
    global network_handle
    token = value['token']
    if not isinstance(token, str) or not 8 <= len(token) <= 512 or not all(32 < ord(c) < 127 for c in token):
        return {'problem': 'AUTHENTICATION'}
    query = {
        name: str(param).lower() if isinstance(param, bool) else param
        for name, param in value['query'].items()
    }
    handle = value.get('networkHandle')
    if handle != network_handle:
        try:
            bind_network(handle or 0)
        except (ImportError, AttributeError, OSError):
            return {'problem': 'UNREACHABLE'}
        network_handle = handle
    started = time.monotonic()
    reply = norbits_torbox.request(
        token, value['endpoint'], query,
        hashes=value.get('hashes'), magnet=value.get('magnet'), cached_only=value.get('cachedOnly', False),
        connect_timeout=value['connectMs'] / 1000, response_timeout=value['readMs'] / 1000,
    )
    reply['workerMs'] = round((time.monotonic() - started) * 1000)
    return reply


def network_problem(error):
    cause = error.reason if isinstance(error, URLError) else error
    if isinstance(cause, socket.gaierror):
        return 'DNS'
    if isinstance(cause, ssl.SSLError):
        return 'TLS'
    if isinstance(cause, TimeoutError):
        return 'TIMEOUT'
    return 'UNREACHABLE'


def reply(raw):
    try:
        if len(raw) > MAX_INPUT:
            raise ValueError('Request too large')
        result = run(json.loads(raw))
        output = json.dumps(result, separators=(',', ':'), ensure_ascii=False).encode()
        if len(output) > MAX_OUTPUT:
            raise ValueError('Response too large')
    except (OSError, http.client.HTTPException) as error:
        output = json.dumps({'problem': network_problem(error)}).encode()
    except Exception:
        # Keep unexpected provider exceptions out of stderr and the framed reply.
        output = b'{"problem":"INCOMPATIBLE"}'
    sys.stdout.buffer.write(struct.pack('!I', len(output)))
    sys.stdout.buffer.write(output)
    sys.stdout.buffer.flush()


def main():
    while raw := sys.stdin.buffer.readline(MAX_INPUT + 1):
        reply(raw)
        if len(raw) > MAX_INPUT:
            return
        raw = b''


if __name__ == '__main__':
    main()
