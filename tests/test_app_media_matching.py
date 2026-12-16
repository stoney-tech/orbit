import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
CHECKPOINT = ROOT / 'linux-release/work/orbit-ui-native/checkpoint/app.asar.unpacked/norbits'
with patch.object(sys, 'path', [str(CHECKPOINT), *sys.path]), patch('signal.signal'):
    import orbit_torrent as resolver
    import norbits_torbox as provider


class MediaMatchingTests(unittest.TestCase):
    movie = {'title': 'Dune', 'year': 2021}
    show = {'title': 'Orbit', 'year': 2020, 'season': 2, 'episode': 4}

    def selected(self, target, names, folder=''):
        digest = 'b' * 40
        batch = [('urn:btih:' + digest, {'magnet': 'fixture'}, 'fixture')]
        item = {'id': 12, 'name': folder, 'files': [
            {'id': i, 'name': name, 'size': 1000-i} for i, name in enumerate(names)]}
        responses = [[{'hash': digest}], {'torrent_id': 12}, item, 'https://fixture.invalid/file']
        with patch.object(resolver, 'torbox_candidates', return_value=batch), \
             patch.object(resolver, 'orion_candidates', return_value=[]), \
             patch.object(resolver, 'candidates', return_value=[]), \
             patch.object(resolver, 'progress'), patch.object(provider, 'api', side_effect=responses) as api:
            try:
                resolver.resolve_request(target, 'fixture', None)
            except RuntimeError as failure:
                self.assertEqual('No matching releases were found.', str(failure))
                self.assertEqual(api.call_count, 3)
                return None
            self.assertEqual(api.call_args.args[1], 'requestdl')
            return api.call_args.kwargs['query']['file_id']

    def test_largest_wrong_video_is_never_signed(self):
        self.assertEqual(self.selected(self.movie, ['Other.2021.mkv', 'Dune.2021.1080p.mp4']), 1)

    def test_folder_does_not_override_mismatch(self):
        for name in ['Dunes.2021', 'Dune.2.2021', 'Dune.1984', 'Dune.2021.Part.II',
                     'Dune.2021.Sample', 'Other', 'Dune.2021.S01E01']:
            with self.subTest(name=name):
                self.assertIsNone(self.selected(self.movie, [name+'.mkv'], 'Dune (2021)'))

    def test_agreeing_year_required(self):
        self.assertIsNone(self.selected(self.movie, ['Dune.1080p.mkv']))
        self.assertIsNone(self.selected({'title':'Dune'}, ['Dune.2021.mkv']))
        self.assertEqual(self.selected(self.movie, ['Dune.1080p.mkv'], 'Dune (2021)'), 0)
        self.assertEqual(self.selected(dict(self.movie, originalTitle='Original'), ['Original.2021.mkv']), 0)

    def test_series_and_both_coordinates_required(self):
        for name in ['Orbit.2020', 'Orbits.2020.S02E04', 'Orbit.2020.S01E04', 'Orbit.2020.S02E05',
                     'Orbit.2020.S02E04-E05', 'Orbit.2020.S02E04E05', 'Orbit.2021.S02E04', 'Orbit.S02E04']:
            with self.subTest(name=name):
                self.assertIsNone(self.selected(self.show, [name+'.mp4']))
        self.assertEqual(self.selected(self.show, ['Other.2020.S02E04.mp4','Orbit.2020.2x04.mkv']), 1)
        self.assertEqual(self.selected(self.show, ['S02E04.mkv'], 'Orbit 2020 Season 02'), 0)

    def test_configuration_and_unavailability_are_distinct_from_empty_results(self):
        for response, message in [(resolver.MissingIndexer('The primary search service is not configured'), 'No external source'),
                                  (OSError(), 'Search unavailable'), (None, 'No matching releases')]:
            with patch.object(resolver, 'torbox_candidates', return_value=[]), \
                 patch.object(resolver, 'orion_candidates', return_value=[]), \
                 patch.object(resolver, 'candidates', side_effect=response, return_value=[]), \
                 patch.object(resolver, 'progress'), self.assertRaisesRegex(RuntimeError, message):
                resolver.resolve_request(self.movie, 'fixture', None)
