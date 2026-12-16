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

    def selected(self, target, names, folder='', picker=None, sizes=None):
        digest = 'b' * 40
        batch = [('urn:btih:' + digest, {'magnet': 'fixture'}, 'fixture')]
        item = {'id': 12, 'name': folder, 'files': [
            {'id': i, 'name': name, 'size': sizes[i] if sizes else 1000-i} for i, name in enumerate(names)]}
        responses = [[{'hash': digest}], {'torrent_id': 12}, item, 'https://fixture.invalid/file']
        with patch.object(resolver, 'torbox_candidates', return_value=batch), \
             patch.object(resolver, 'orion_candidates', return_value=[]), \
             patch.object(resolver, 'candidates', return_value=[]), \
             patch.object(resolver, 'progress'), patch.object(provider, 'api', side_effect=responses) as api:
            try:
                resolver.resolve_request(target, 'fixture', None, picker)
            except resolver.ChooseFile:
                self.assertEqual(api.call_count, 3)
                raise
            except RuntimeError as failure:
                self.assertEqual('No matching releases were found.', str(failure))
                self.assertEqual(api.call_count, 3)
                return None
            self.assertEqual(api.call_args.args[1], 'requestdl')
            return api.call_args.kwargs['query']['file_id']

    def test_episode_title_years_neither_verify_nor_reject(self):
        for year in (2005, 1984, 2001):
            match = resolver.playback_file_filter(dict(title='The Office', year=year), 2, 1)
            for title in [' - 1984', ' - 2001', '.Back.to.1984', '.2001.A.Space.Odyssey']:
                name = f'The.Office.S02E01{title}.1080p.mkv'
                self.assertEqual(match({'name': name}, '', True), 1, name)
        match = resolver.playback_file_filter(dict(title='The Office', year=2005), 2, 1)
        self.assertEqual(match({'name': 'The.Office.2005.S02E01 - 1984.mkv'}, '', True), 3)
        self.assertFalse(match({'name': 'The.Office.S02E01 - 02.mkv'}, '', True))

    def test_episode_suffix_year_verifies_the_series(self):
        target = dict(title='The Office', year=2005, season=2, episode=1, multipleYears=True)
        self.assertEqual(self.selected(target, ['The.Office.S02E01.2005.1080p.mkv']), 0)
        self.assertEqual(self.selected(target, ['S02E01.2005.mkv'], 'The Office'), 0)

    def test_conflicting_episode_suffix_cannot_verify_even_with_supporting_evidence(self):
        target = dict(title='The Office', year=2005, season=2, episode=1, imdbId='tt0386676')
        for name in ['The.Office.S02E01.2001.tt0386676.mkv', 'The.Office.2005.S02E01.2001.mkv',
                     'S02E01.2001.mkv', 'The.Office.S02E01.2005.2001.mkv']:
            with self.subTest(name=name):
                self.assertIsNone(self.selected(target, [name], 'The Office (2005)'))

    def test_dune_collection_distinguishes_remakes_before_ranking_size(self):
        target = dict(self.movie, multipleYears=True)
        self.assertIsNone(self.selected(target, ['Dune.1984.1080p.mkv'], 'Dune.1984', sizes=[9]))
        self.assertEqual(self.selected(target, ['Dune.2021.1080p.mkv'], 'Dune.2021.1080p', sizes=[5]), 0)
        with self.assertRaises(resolver.ChooseFile):
            self.selected(target, ['Dune.1080p.mkv'], 'Dune.1080p', sizes=[5])
        self.assertIsNone(self.selected(target, ['Dune.Part.Two.2024.mkv'], 'Dune.Part.Two.2024', sizes=[9]))
        self.assertEqual(self.selected(target, ['Dune.1984.mkv', 'Dune.2021.mkv'],
                                       'Dune Collection', sizes=[9, 5]), 1)

    def test_largest_wrong_video_is_never_signed(self):
        self.assertEqual(self.selected(self.movie, ['Other.2021.mkv', 'Dune.2021.1080p.mp4']), 1)

    def test_folder_does_not_override_mismatch(self):
        for name in ['Dunes.2021', 'Dune.2.2021', 'Dune.1984', 'Dune.2021.Part.II',
                     'Dune.2021.Sample', 'Other', 'Dune.2021.S01E01']:
            with self.subTest(name=name):
                self.assertIsNone(self.selected(self.movie, [name+'.mkv'], 'Dune (2021)'))

    def test_unique_exact_title_can_supply_missing_year(self):
        self.assertEqual(self.selected(self.movie, ['Dune.1080p.mkv']), 0)
        self.assertEqual(self.selected({'title':'Dune'}, ['Dune.2021.mkv']), 0)
        self.assertEqual(self.selected(self.show, ['Orbit.S02E04.mp4']), 0)
        self.assertEqual(self.selected(self.movie, ['Dune.1080p.mkv'], 'Dune (2021)'), 0)
        self.assertEqual(self.selected(dict(self.movie, originalTitle='Original'), ['Original.2021.mkv']), 0)

    def test_series_and_both_coordinates_required(self):
        for name in ['Orbit.2020', 'Orbits.2020.S02E04', 'Orbit.2020.S01E04', 'Orbit.2020.S02E05',
                     'Orbit.2020.S02E04-E05', 'Orbit.2020.S02E04E05', 'Orbit.2021.S02E04']:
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

    def test_exact_year_beats_size_and_release_words_do_not_hide_conflicts(self):
        target = {'title': 'Fresh Movie', 'year': 2024}
        names = ['Fresh.Movie.mp4', 'Fresh.Movie.Group.2024.mp4']
        self.assertEqual(self.selected(target, names), 1)
        self.assertTrue(resolver.matches_movie('Fresh.Movie.Group.2024', 'Fresh Movie', 2024))
        self.assertTrue(resolver.matches_movie('Fresh.Movie', 'Fresh Movie', 2024))
        for name in ['Fresh.Movies', 'Fresh.Movie.Group.2023', 'Fresh.Movie.Part.II', 'Fresh.Movie.1080p.2023']:
            self.assertIsNone(self.selected(target, [name+'.mp4']))

    def test_remakes_prompt_before_signing_and_only_explicit_choice_plays(self):
        names = ['Dune.1984.mp4', 'Dune.2021.mp4']
        with self.assertRaises(resolver.ChooseFile):
            self.selected({'title':'Dune'}, names)
        with self.assertRaises(resolver.ChooseFile):
            self.selected(dict(self.movie, multipleYears=True), ['Dune.mp4'], picker=lambda _: -1)
        self.assertEqual(self.selected({'title':'Dune'}, names, picker=lambda options: options.index(names[1])), 1)

    def test_id_never_overrides_wrong_title_or_year(self):
        target = dict(self.movie, imdbId='tt0123456', multipleYears=True)
        self.assertEqual(self.selected(target, ['Dune.tt0123456.mkv']), 0)
        for name in ['Dunes.tt0123456', 'Dune.1984.tt0123456', 'Dune.tt1234567']:
            self.assertIsNone(self.selected(target, [name+'.mkv']))

    def test_size_supports_only_exact_movies_and_never_overrides_remakes(self):
        minimum = 100 * 1024 * 1024
        names = ['Dune.mp4', 'Dune.1080p.mkv']
        self.assertEqual(self.selected(self.movie, names, sizes=[minimum - 1, minimum]), 1)
        with self.assertRaises(resolver.ChooseFile):
            self.selected(self.movie, names, sizes=[minimum - 1, minimum - 1])
        with self.assertRaises(resolver.ChooseFile):
            self.selected({'title':'Dune'}, ['Dune.1984.mp4','Dune.2021.mp4'], sizes=[1, minimum])
        self.assertIsNone(self.selected(self.movie, ['Dune.1984.mp4'], 'Dune 2021', sizes=[minimum]))
        self.assertEqual(self.selected(self.movie, ['Dune.2021.mp4'], 'Dune 1984'), 0)
