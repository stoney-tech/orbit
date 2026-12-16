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

    def selected(self, target, names, folder='', picker=None, sizes=None, listing=''):
        digest = 'b' * 40
        batch = [('urn:btih:' + digest, {'magnet': 'fixture', 'title': listing}, 'fixture')]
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

    def test_numeric_episode_titles_require_choice_unless_independently_verified(self):
        rows = (ROOT / 'tests/episode-matching.tsv').read_text().splitlines()[1:]
        for row in rows:
            title, year, season, episode, imdb, folder, name, expected = row.split('\t')
            target = dict(title=title, year=int(year), season=int(season), episode=int(episode))
            if imdb != '-':
                target['imdbId'] = imdb
            folder = '' if folder == '-' else folder
            with self.subTest(row=row):
                match = resolver.playback_file_filter(target, int(season), int(episode))
                score = match({'name': name}, folder, True)
                self.assertEqual('verified' if score >= 2 else 'possible' if score else 'reject', expected)
                if expected == 'possible':
                    with self.assertRaises(resolver.ChooseFile):
                        self.selected(target, [name], folder, sizes=[500_000_000])
                    self.assertEqual(self.selected(target, [name], folder, picker=lambda _: 0), 0)
                elif expected == 'verified':
                    self.assertEqual(self.selected(target, [name], folder), 0)
                else:
                    self.assertIsNone(self.selected(target, [name], folder))

    def test_discovery_retains_ambiguous_candidates_for_review(self):
        item = dict(title='Show.S01E01.1917.AV1', rank=1, poor_source=False,
                    magnet='magnet:?xt=urn:btih:' + 'b' * 40)
        self.assertTrue(resolver.eligible([item], set(), 1917, True, 'Show', 1, 1)[0][1]['requires_choice'])
        self.assertFalse(resolver.eligible([dict(item, title='Show.2001.S01E01.1917')], set(), 1917, True, 'Show', 1, 1))

    def test_ambiguous_listing_requires_a_choice_for_a_plain_episode_file(self):
        target = dict(title='Show', year=1917, season=1, episode=1)
        with self.assertRaises(resolver.ChooseFile):
            self.selected(target, ['Show.S01E01.mkv'], listing='Show.S01E01.1917.AV1')
        self.assertEqual(self.selected(target, ['Show.S01E01.1917.mkv', 'Show.1917.S01E01.mkv']), 1)

    def test_sequels_require_choice_through_final_selection(self):
        for row in (ROOT / 'tests/movie-sequels.tsv').read_text().splitlines()[1:]:
            title, year, name, expected = row.split('\t')
            target = dict(title=title, year=int(year))
            with self.subTest(name=name):
                score = resolver.playback_file_filter(target, 0, 0)({'name': name}, '', True)
                self.assertEqual('verified' if score > 1 else 'possible' if score else 'reject', expected)
                if expected == 'possible':
                    with self.assertRaises(resolver.ChooseFile):
                        self.selected(target, [name], sizes=[500_000_000])
                else:
                    self.assertEqual(self.selected(target, [name]), 0 if expected == 'verified' else None)

    def test_movie_tags_preserve_eligibility_without_verifying(self):
        for row in (ROOT / 'tests/movie-tags.tsv').read_text().splitlines()[1:]:
            title, year, name = row.split('\t')
            target = dict(title=title, year=int(year))
            with self.subTest(name=name):
                self.assertTrue(resolver.matches_movie(name[:-4], title, int(year)))
                match = resolver.playback_file_filter(target, 0, 0)
                self.assertEqual(match({'name': name}, '', True), 1)
                self.assertEqual(self.selected(target, [name], sizes=[500_000_000]), 0)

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
