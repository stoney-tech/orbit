"""Exercise urllib's real redirect handlers without opening a socket."""
import io
import json
import sys
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib import request
from urllib.error import HTTPError
from urllib.response import addinfourl

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / 'linux-release/work/orbit-ui-native/checkpoint/app.asar.unpacked/norbits'
with patch.object(sys, 'path', [str(WORKER), *sys.path]):
    import norbits_orion as orion
    import norbits_torbox as provider
    import norbits_torbox_search as search
    import norbits_torrent_search as indexer

TARGET = 'https://second.invalid/media'
TITLE = {'imdbId': 'tt1234567'}


class ProviderRedirects(unittest.TestCase):
    def setUp(self):
        self.requests = []
        self.location = TARGET
        self.code = 302
        self.payload = {'success': True, 'data': {'torrents': []}}

        def respond(handler, req):
            self.requests.append(req)
            if len(self.requests) > 1 and req.has_header('Authorization'):
                self.fail('Authorization reached a redirected request')
            if len(self.requests) > 1:
                self.fail('Unexpected second request')
            redirect = len(self.requests) == 1 and self.code != 200
            headers = Message()
            if redirect and self.location:
                headers['Location'] = self.location
            body = b'' if redirect else json.dumps(self.payload).encode()
            reply = addinfourl(io.BytesIO(body), headers, req.full_url, self.code if redirect else 200)
            reply.msg = 'fixture'
            return reply

        self.enterContext(patch('socket.create_connection', side_effect=AssertionError('offline only')))
        self.enterContext(patch.object(request, '_opener', None))
        self.enterContext(patch.object(request, 'getproxies', return_value={}))
        self.enterContext(patch.object(request.HTTPSHandler, 'https_open', respond))
        self.enterContext(patch.object(request.HTTPHandler, 'http_open', respond))

    def assert_stopped(self, call, error):
        with self.assertRaises(error):
            call()
        self.assertEqual(len(self.requests), 1)

    def test_item_cross_origin(self):
        self.assert_stopped(lambda: provider.myitem('synthetic', 42), RuntimeError)

    def test_authenticated_post(self):
        self.assert_stopped(lambda: provider.api('synthetic', 'checkcached', body=b'{}'), HTTPError)

    def test_search_cross_origin(self):
        self.assert_stopped(lambda: search.search('synthetic', TITLE), RuntimeError)

    def test_same_origin_is_also_not_followed(self):
        self.location = '/other'
        self.assert_stopped(lambda: provider.myitem('synthetic', 42), RuntimeError)

    def test_orion_post(self):
        self.assert_stopped(lambda: orion.search({'token': 'synthetic'}, TITLE), orion.OrionError)

    def test_keyed_indexer(self):
        self.assert_stopped(lambda: indexer.search('https://index.invalid/api', 'synthetic', 'Film'), HTTPError)

    def test_search_without_redirect(self):
        self.code = 200
        self.assertEqual(search.search('synthetic', TITLE), [])
        self.assertEqual(len(self.requests), 1)

    def sign(self):
        return provider.sign_file('synthetic', 'key', {}, 'fixture', 42, {'id': 1})

    def test_signed_json(self):
        self.code = 200
        self.payload['data'] = TARGET
        self.assertEqual(self.sign()[-1], TARGET)

    def test_missing_location(self):
        self.location = None
        with self.assertRaises(HTTPError):
            self.sign()

    def test_insecure_location(self):
        self.location = 'http://second.invalid/file'
        self.assertIsNone(self.sign())
        self.assertEqual(len(self.requests), 1)

    def tearDown(self):
        # Record only presence, never the header contents.
        if self.requests and self.requests[0].host.endswith('.torbox.app'):
            self.assertTrue(self.requests[0].has_header('Authorization'))


def signed_redirect(code):
    def check(self):
        self.code = code
        self.assertEqual(self.sign()[-1], TARGET)
        self.assertEqual(len(self.requests), 1)
    return check


for code in (302, 303, 307, 308):
    setattr(ProviderRedirects, f'test_signed_{code}', signed_redirect(code))
