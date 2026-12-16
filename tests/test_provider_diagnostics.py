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
