import contextlib
import io
import json
import runpy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / 'linux-release/work/orbit-ui-native/checkpoint/app.asar.unpacked/norbits'
BRIDGE = ROOT / 'shared-app-inputs/lib/torbox-python'


class ProviderDiagnostics(unittest.TestCase):
    def failure(self, error):
        output = io.StringIO()
        with patch.object(sys, 'path', [str(WORKER), *sys.path]), \
                patch('norbits_cache.Cache', side_effect=error), patch('signal.signal'), \
                patch('sys.stdin', io.StringIO('{"torboxToken":"fixture"}')), \
                contextlib.redirect_stdout(output), self.assertRaises(SystemExit) as exit_info:
            runpy.run_path(str(WORKER / 'orbit_torrent.py'), run_name='__main__')
        self.assertEqual(exit_info.exception.code, 1)
        return json.loads(output.getvalue())

    def test_request_target(self):
        error = RuntimeError('GET /?apikey=synthetic Authorization: Bearer fixture')
        self.assertTrue(self.failure(error) == {'category': 'provider', 'error': 'The provider request failed.'})

    def test_authentication(self):
        message = 'TorBox rejected the credentials.'
        self.assertEqual(self.failure(RuntimeError(message)), {'category': 'authentication', 'error': message})

    def test_timeout(self):
        self.assertEqual(self.failure(TimeoutError('private')), {
            'category': 'timeout', 'error': 'The provider request timed out.'})

    def test_ambiguous_without_picker(self):
        with patch.object(sys, 'path', [str(WORKER), *sys.path]), patch('signal.signal'):
            worker = runpy.run_path(str(WORKER / 'orbit_torrent.py'))
        resolve = worker['resolve_request']
        def defer(*args, deferred, **kwargs):
            deferred[1] = ('key', {}, 'fixture', 1, {'name': 'Film.mp4'})

        with patch.dict(resolve.__globals__, torbox_candidates=lambda *_: [('key', {}, 'fixture')],
                        orion_candidates=lambda *_: [], candidates=lambda *_: [],
                        torbox_resolve=defer, progress=lambda *_args, **_kwargs: None), \
                self.assertRaises(worker['ChooseFile']) as caught:
            resolve({'title': 'Film', 'multipleYears': True, 'mode': 'queue'}, 'fixture', None)
        self.assertEqual(worker['diagnostic_error'](caught.exception),
                         {'category': 'choose-file', 'error': 'Choose a file.'})

    def test_invalid_safety_flag(self):
        message = 'Video unavailable. TorBox returned an invalid safety flag.'
        self.assertEqual(self.failure(RuntimeError(message)), {'category': 'unavailable', 'error': message})

    def test_positive_safety_flag(self):
        message = 'TorBox flagged this download or file. It is unavailable.'
        self.assertEqual(self.failure(RuntimeError(message)), {'category': 'flagged', 'error': message})

    def test_unrecognized_error_remains_generic(self):
        self.assertEqual(self.failure(RuntimeError('Choose a file. private detail')),
                         {'category': 'provider', 'error': 'The provider request failed.'})

    def bridge(self, error):
        with patch.dict(sys.modules), patch.object(sys, 'path', [str(BRIDGE), *sys.path]):
            sys.modules.pop('norbits_torbox', None)
            import orbit_torbox_bridge as bridge
            with patch.object(bridge, 'run', side_effect=error), patch('sys.stdout') as stream:
                stream.buffer = io.BytesIO()
                bridge.reply(b'{}')
                raw = stream.buffer.getvalue()
                self.assertEqual(int.from_bytes(raw[:4], 'big'), len(raw)-4)
                return json.loads(raw[4:])

    def test_unexpected_bridge_error(self):
        self.assertEqual(self.bridge(RuntimeError('private')), {'problem': 'INCOMPATIBLE'})

    def test_bridge_network(self):
        self.assertEqual(self.bridge(TimeoutError('private')), {'problem': 'TIMEOUT'})
