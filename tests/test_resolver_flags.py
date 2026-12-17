import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
CHECKPOINT = ROOT / 'linux-release/work/orbit-ui-native/checkpoint/app.asar.unpacked/norbits'
with patch.object(sys, 'path', [str(CHECKPOINT), *sys.path]), patch('signal.signal'):
    import orbit_torrent as resolver
    import norbits_torbox as provider


class ResolverFlags(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.signs = []
        self.reads = 0
        self.cached = True
        self.file = {'id': 0, 'name': 'Film.2021.mkv'}
        self.item = {'id': 42, 'download_finished': True, 'download_present': True, 'files': [self.file]}
        self.latest = self.item
        digest = 'a' * 40
        batch = [('urn:btih:' + digest, {'magnet': 'fixture'}, 'fixture')]

        def api(_, endpoint, **kwargs):
            if endpoint == 'checkcached':
                return [{'hash': digest}] if self.cached else []
            if endpoint == 'createtorrent':
                return {'torrent_id': 42}
            if endpoint == 'myitem':
                self.reads += 1
                return self.item if self.reads == 1 else self.latest
            self.assertEqual(endpoint, 'requestdl')
            self.signs.append(kwargs['query']['file_id'])
            return 'https://fixture.invalid/file'

        for name, value in [('torbox_candidates', batch), ('orion_candidates', []), ('candidates', [])]:
            self.enterContext(patch.object(resolver, name, return_value=value))
        self.enterContext(patch.object(provider, 'api', api))
        self.enterContext(patch.object(resolver, 'progress',
                          lambda stage, **data: self.events.append((stage, data))))

    def resolve(self, mode='play'):
        resolver.resolve_request({'title': 'Film', 'year': 2021, 'mode': mode}, 'fixture', None)

    def blocked(self, mode, positive=True):
        with self.assertRaises(RuntimeError) as caught:
            self.resolve(mode)
        self.assertEqual(str(caught.exception), 'TorBox flagged this download or file. It is unavailable.'
                         if positive else 'Video unavailable. TorBox returned an invalid safety flag.')
        self.assertEqual(self.signs, [])
        self.assertNotIn('torbox-complete', [stage for stage, _ in self.events])

    def test_pending_then_ready(self):
        self.cached = False
        self.latest = dict(self.item, download_state='completed')
        self.item.update(download_finished=False, download_state='downloading')
        with patch('time.sleep') as sleep:
            self.resolve('queue')
        sleep.assert_called_once()
        self.assertEqual(self.reads, 2)
        stages = [stage for stage, _ in self.events if stage.startswith('torbox-')]
        self.assertEqual(stages[-3:], ['torbox-download', 'torbox-download', 'torbox-complete'])
        self.assertEqual(self.signs, [])

    def test_flag_changed_during_picker(self):
        self.file['name'] = 'Film.mkv'

        def choose(names):
            self.latest = dict(self.item, files=[dict(self.file, infected=True)])
            return 0

        with self.assertRaisesRegex(RuntimeError, 'flagged.*unavailable'):
            resolver.resolve_request({'title': 'Film', 'year': 2021, 'multipleYears': True},
                                     'fixture', None, choose)
        self.assertEqual(self.reads, 2)
        self.assertEqual(self.signs, [])

    def test_flagged_file_on_earlier_poll(self):
        self.cached = False
        self.latest = dict(self.item, files=[dict(self.file)])
        self.item['download_finished'] = False
        self.file['infected'] = True
        with patch('time.sleep'):
            self.blocked('queue')
        self.assertEqual(self.reads, 1)

    def test_flag_changed_on_final_poll(self):
        self.cached = False
        self.latest = dict(self.item, is_infected=True)
        self.item['download_finished'] = False
        with patch('time.sleep'):
            self.blocked('queue')
        self.assertEqual(self.reads, 2)

    def test_queue_cannot_report_partial_safety(self):
        self.item['files'].append({'id': 1, 'name': 'extra.txt', 'infected': True})
        self.blocked('queue')

    def test_duplicate_flagged_id(self):
        self.item['files'].append({'id': 0, 'infected': True})
        self.blocked('play')

    def test_duplicate_malformed_id(self):
        self.item['files'].append({'id': 0, 'infected': 1})
        self.blocked('play', positive=False)

    def test_positive_duplicate_wins_in_either_order(self):
        self.item['files'].append({'id': 0, 'infected': True})
        self.file['infected'] = 'true'
        self.blocked('play')
        self.item['files'].reverse()
        self.blocked('play')

    def test_deferred_selection_uses_only_selected_id(self):
        self.file['name'] = 'Film.mkv'
        self.latest = dict(self.item, files=[dict(self.file, infected=0), {'id': 1, 'infected': True}])
        self.blocked('play', positive=False)

    def test_allowed_sibling(self):
        self.item['files'].append({'id': 1, 'name': 'Film.2021.mkv', 'size': 500, 'infected': 0})
        self.resolve()
        self.assertEqual(self.signs, [0])

    def test_deferred_disappeared(self):
        self.file['name'] = 'Film.mkv'
        self.latest = None
        with self.assertRaisesRegex(RuntimeError, 'not available yet'):
            self.resolve()
        self.assertEqual(self.signs, [])


def flag_case(stage, field, value, blocked):
    def check(self):
        self.cached = stage != 'poll'
        mode = 'queue' if stage in ('poll', 'cached_queue', 'deferred_queue') else 'play'
        if stage.startswith('deferred'):
            self.file['name'] = 'Film.mkv'
            self.latest = dict(self.item, files=[dict(self.file)])
        if value is not ...:
            target = self.latest if field == 'is_infected' else self.latest['files'][0]
            target[field] = value
        if blocked:
            self.blocked(mode, positive=value is True)
        else:
            self.resolve(mode)
            if mode == 'queue':
                self.assertIn('torbox-complete', [name for name, _ in self.events])
            else:
                self.assertEqual(self.signs, [0])
            self.assertNotRegex(str(self.events).lower(), 'clean|virus.free|malware.free')
        self.assertEqual(self.reads, 2 if stage.startswith('deferred') else 1)
    return check


for stage in ('fetch', 'cached_queue', 'poll', 'deferred', 'deferred_queue'):
    for field in ('is_infected', 'infected'):
        for label, value in [('absent', ...), ('null', None), ('false', False), ('true', True),
                             ('string', 'false'), ('empty', ''), ('zero', 0), ('one', 1),
                             ('object', {}), ('array', [])]:
            setattr(ResolverFlags, f'test_{stage}_{field}_{label}',
                    flag_case(stage, field, value, label not in ('absent', 'null', 'false')))


def readiness_case(stage, changes, message):
    def check(self):
        self.cached = stage != 'poll'
        if stage.startswith('deferred'):
            self.file['name'] = 'Film.mkv'
            self.latest = dict(self.item)
        for field, value in changes.items():
            if value is ...:
                del self.latest[field]
            else:
                self.latest[field] = value
        mode = 'play' if stage.endswith('play') else 'queue'
        with patch('time.sleep', side_effect=AssertionError('Unexpected retry')):
            try:
                self.resolve(mode)
            except RuntimeError as error:
                self.assertRegex(str(error), message)
            else:
                self.fail(f'Unexpected success: signs={self.signs}, events={self.events}')
        self.assertEqual(self.signs, [])
        self.assertNotIn('torbox-complete', [name for name, _ in self.events])
    return check


for stage in ('cached_play', 'cached_queue', 'deferred_play', 'deferred_queue', 'poll'):
    for state in ('error', 'failed', 'dead', 'missingfiles', ' FAILED '):
        setattr(ResolverFlags, f'test_{stage}_terminal_{state.strip()}',
                readiness_case(stage, {'download_state': state}, 'could not download'))
    if stage != 'poll':
        for label, changes in [
            ('unfinished', {'download_finished': False, 'download_state': 'complete'}),
            ('missing_finished', {'download_finished': ...}),
            ('not_present', {'download_present': False}),
            ('missing_present', {'download_present': ...}),
            ('malformed', {'download_finished': 'true', 'download_present': 1}),
            ('airlocked', {'airlocked': True}),
        ]:
            setattr(ResolverFlags, f'test_{stage}_{label}',
                    readiness_case(stage, changes, 'not available yet'))
