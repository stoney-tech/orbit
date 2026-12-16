import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit


def load(name, directory):
    path = Path(__file__).resolve().parents[1] / directory / 'norbits_torbox.py'
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


bridge = load('bridge', 'shared-app-inputs/lib/torbox-python')
provider = load('checkpoint', 'linux-release/work/orbit-ui-native/checkpoint/app.asar.unpacked/norbits')
HASH = 'a' * 40
BATCH = [('urn:btih:' + HASH, {'magnet': 'fixture'}, 'fixture')]
ITEM = {'id': 42, 'download_finished': True, 'download_present': True, 'files': [
    {'id': 1, 'name': 'Show.S01E01.mp4', 'size': 200},
    {'id': 2, 'name': 'Show.S01E02.mkv', 'size': 100},
]}
LINK = 'https://fixture.invalid/video'


def reply(data):
    return io.BytesIO(json.dumps({'success': True, 'data': data}).encode())


def missing():
    return HTTPError('fixture', 404, 'missing', {}, reply(None))


class TorBoxTests(unittest.TestCase):
    def test_bridge_routes_and_pagination(self):
        for group in ('torrents', 'usenet', 'webdl'):
            for route, query, data in [('myitem', {'id': 42, 'files': True}, ITEM),
                                       ('mylist', {'offset': 50, 'limit': 50}, [ITEM])]:
                endpoint = group + '/' + route
                with patch.object(bridge, 'build_opener') as opener:
                    response = opener.return_value.open.return_value
                    response.getcode.return_value = 200
                    response.read.return_value = reply(data).read()
                    result = bridge.request('fixture', endpoint, query)
                    self.assertEqual(result['payload']['data'], data)
                    request = opener.return_value.open.call_args.args[0]
                    url = urlsplit(request.full_url)
                    self.assertEqual(url.path, '/v1/api/' + endpoint)
                    self.assertEqual(parse_qs(url.query), {k: [str(v)] for k, v in query.items()})
            with self.assertRaises(ValueError):
                bridge.request('fixture', group + '/unknown', {})

    def test_bridge_preserves_missing_status(self):
        with patch.object(bridge, 'build_opener') as opener:
            opener.return_value.open.side_effect = missing()
            self.assertEqual(bridge.request('fixture', 'torrents/myitem', {'id': 42}), {'status': 404})

    def test_cached_episode_still_resolves(self):
        responses = [reply([{'hash': HASH}]), reply({'torrent_id': 42}), reply(ITEM), reply(LINK)]
        with patch.object(provider, 'urlopen', side_effect=responses) as transport:
            self.assertEqual(provider.resolve('fixture', BATCH, (1, 2)), (*BATCH[0], LINK))
        urls = [urlsplit(call.args[0].full_url) for call in transport.call_args_list]
        self.assertEqual([url.path.split('/')[-1] for url in urls],
                         ['checkcached', 'createtorrent', 'myitem', 'requestdl'])
        self.assertEqual(parse_qs(urls[2].query), {'id': ['42'], 'files': ['true'], 'bypass_cache': ['true']})
        self.assertEqual(parse_qs(urls[3].query)['file_id'], ['2'])

    def test_queue_polls_through_404(self):
        events = []
        with patch.object(provider, 'urlopen', side_effect=[reply({'torrent_id': 42}), missing(), reply(ITEM)]):
            provider.queue('fixture', BATCH, lambda name, **kw: events.append(name), interval=0)
        self.assertEqual(events, ['torbox-queued', 'torbox-download', 'torbox-complete'])

    def test_pending_is_distinct_from_no_matching_episode(self):
        for response in [missing(), reply(None), reply({'id': 42, 'files': None})]:
            with patch.object(provider, 'urlopen', side_effect=[reply([{'hash': HASH}]), reply({'torrent_id': 42}), response]):
                with self.assertRaisesRegex(RuntimeError, 'not available yet'):
                    provider.resolve('fixture', BATCH)
        with patch.object(provider, 'api', side_effect=[[{'hash': HASH}], {'torrent_id': 42}, ITEM]):
            self.assertIsNone(provider.resolve('fixture', BATCH, (2, 1)))

    def test_invalid_item_and_transport_errors(self):
        for response, message in [(reply([ITEM]), 'invalid item'), (reply({'id': 7}), 'invalid item'),
                                  (HTTPError('fixture', 401, '', {}, None), 'credentials'),
                                  (HTTPError('fixture', 503, '', {}, None), 'unavailable'),
                                  (TimeoutError(), 'reach')]:
            with patch.object(provider, 'urlopen', side_effect=[response]):
                with self.assertRaisesRegex(RuntimeError, message):
                    provider.myitem('fixture', 42)


class ProviderCompatibilityTests(unittest.TestCase):
    def test_cached_movie_preserves_reference_and_file_zero(self):
        movie = {'id': 42, 'download_finished': True, 'download_present': True, 'files': [{'id': 0, 'short_name': 'Orbit.2024.mkv', 'size': 10}]}
        with patch.object(provider, 'api', side_effect=[{HASH: True}, {'torrent_id': 42}, movie, LINK]) as api:
            self.assertEqual(provider.resolve('fixture', BATCH), (*BATCH[0], LINK))
            self.assertEqual(api.call_args.kwargs['query']['file_id'], 0)

    def test_cache_miss_does_not_create_or_sign(self):
        with patch.object(provider, 'api', return_value=[]) as api:
            self.assertIsNone(provider.resolve('fixture', BATCH))
            self.assertEqual(api.call_count, 1)

    def test_alternate_episode_marker_still_resolves(self):
        item = {'id': 42, 'download_finished': True, 'download_present': True, 'files': [{'id': 7, 'name': 'Show.1x02.mp4'}]}
        with patch.object(provider, 'api', side_effect=[[{'hash': HASH}], {'torrent_id': 42}, item, LINK]):
            self.assertEqual(provider.resolve('fixture', BATCH, (1, 2)), (*BATCH[0], LINK))

    def test_rejected_create_and_sign_credentials_are_not_search_misses(self):
        for prefix in [[{HASH: True}], [{HASH: True}, {'torrent_id': 42}, ITEM]]:
            denied = HTTPError('fixture', 401, '', {}, None)
            with patch.object(provider, 'api', side_effect=prefix + [denied]):
                with self.assertRaisesRegex(RuntimeError, 'credentials'):
                    provider.resolve('fixture', BATCH, (1, 2))
