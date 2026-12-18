import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'shared-app-inputs/lib/playback-extras'))
import orbit_skip_markers as markers


class FireTvCreditsTest(unittest.TestCase):
    def setUp(self):
        self.context = dict(session='test-episode', file='a' * 64, season=1, episode=2,
                            runtime=600_000, seekable=True)

    def cues(self, **options):
        return markers.execute(dict(context=self.context, remote=False, **options))['markers']

    def test_final_chapter_is_opt_in_and_series_only(self):
        chapters = [dict(start=0, title='Episode'), dict(start=540_000, title='End Credits')]
        self.assertEqual([], self.cues(chapters=chapters))
        cue, = self.cues(upNext=True, chapters=chapters)
        self.assertEqual(('credits', 540_000, 600_000), (cue['kind'], cue['start'], cue['end']))
        self.context.update(season=None, episode=None)
        self.assertEqual([], self.cues(upNext=True, chapters=chapters))

    def test_near_eof_exact_marker_and_intro_guards(self):
        segments = dict(file=self.context['file'], runtime=600_000,
                        segments=[dict(kind='credits', start=570_000, end=599_900)])
        self.assertEqual([], self.cues(exactSegments=segments))
        self.assertEqual(570_000, self.cues(upNext=True, exactSegments=segments)[0]['start'])
        self.assertIsNone(markers.marker('intro', (0, 59_900), 60_000, 'chapters', up_next=True))
        self.assertIsNone(markers.marker('credits', (30_000, 60_000), 60_000, 'chapters', up_next=True))

    def test_aniskip_ending_can_reach_eof_but_uncorroborated_introdb_cannot(self):
        response = dict(found=True, results=[dict(episodeLength=600, skipType='ed',
                                                 interval=dict(startTime=540, endTime=600))])
        self.assertEqual([], markers.aniskip(response, 600_000, [], []))
        self.assertEqual(540_000, markers.aniskip(response, 600_000, [], [], up_next=True)[0]['start'])
        context = markers.PlaybackContext.parse(dict(self.context, imdb='tt1234567'))
        data = dict(imdb_id=context.imdb, season=1, episode=2, media_type='tv', is_movie=False,
                    outro=dict(start_ms=540_000, end_ms=600_000, confidence=1))
        diagnostics = []
        self.assertEqual([], markers.introdb(data, context, [], diagnostics, up_next=True))
        self.assertIn('introdb_credits_unconfirmed', diagnostics)
