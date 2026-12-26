"""Validate chapter and episode timing against the selected playback timeline."""

import json
import math
from pathlib import Path
import re

from orbit_playback_context import PlaybackContext, Unavailable, api_json, milliseconds


INTRODB = 'api.introdb.app'
ANISKIP = 'api.aniskip.com'
INTRO = re.compile(r'^(?:intro(?:duction)?|opening(?: (?:credits|titles?|theme(?: song)?|sequence))?|main titles?|titles? sequence)$')
CREDITS = re.compile(r'^(?:credits|(?:end|ending|closing|final) (?:credits|titles?))$')
STORY = re.compile(r'^(?:recap|previously(?: on .*)?|post credits?(?: scene)?|(?:story|episode|part)(?: \d+)?)$')


def bounded(start, end, runtime):
    if type(start) is int and type(end) is int and 0 <= start < end <= runtime:
        return start, end
    return None


def marker(kind, interval, runtime, source, *, automatic=False, confidence=None, up_next=False):
    if interval is None:
        return None
    start, end = interval
    # EOF is never a seek target. Only the opt-in credits cue may reach it.
    if end > runtime - 1000 and not (up_next and kind == 'credits' and end <= runtime):
        return None
    if not 2_000 <= end - start <= 240_000:
        return None
    if (kind == 'intro' and start > runtime / 3) or (kind == 'credits' and start < runtime * .60):
        return None
    result = dict(kind=kind, start=start, end=end, source=source, automatic=automatic)
    if type(confidence) in (int, float) and math.isfinite(confidence) and 0 <= confidence <= 1:
        result['confidence'] = confidence
    return result


def single(candidates, kind, diagnostics):
    if len(candidates) == 1:
        return candidates[0]
    if len(candidates) > 1:
        diagnostics.append('conflicting_' + kind)
    return None


def chapter_markers(value, runtime, diagnostics, *, up_next=False):
    options = {'intro': [], 'credits': []}
    if not isinstance(value, list) or len(value) > 256:
        return []
    previous = -1
    timeline = []
    for index, chapter in enumerate(value):
        start = chapter.get('start') if isinstance(chapter, dict) else None
        # A container's first timestamp can precede mpv's timeline by audio priming.
        if index == 0 and type(start) is int and -100 <= start < 0:
            start = 0
        if type(start) is not int or not previous < start < runtime:
            diagnostics.append('invalid_chapters')
            return []
        label = chapter.get('title')
        label = re.sub(r'[^\w]+', ' ', label.lower()).strip() if isinstance(label, str) and len(label) <= 160 else ''
        timeline.append((start, label))
        previous = start
    if up_next:
        timeline.append((runtime, ''))
    for (start, label), (end, _) in zip(timeline, timeline[1:]):
        kind = 'intro' if INTRO.fullmatch(label) else 'credits' if CREDITS.fullmatch(label) else None
        if kind:
            item = marker(kind, (start, end), runtime, 'chapters', automatic=kind == 'intro', up_next=up_next)
            if item:
                options[kind].append(item)
    return [item for kind, values in options.items() if (item := single(values, kind, diagnostics))]


def protected_chapters(chapters, runtime):
    if not isinstance(chapters, list):
        return []
    checked = []
    for index, item in enumerate(chapters[:256]):
        if not isinstance(item, dict) or not isinstance(item.get('title'), str):
            continue
        label = re.sub(r'[^\w]+', ' ', item['title'].lower()).strip()
        if not STORY.fullmatch(label):
            continue
        after = chapters[index + 1] if index + 1 < len(chapters) else {'start': runtime}
        if isinstance(after, dict) and (interval := bounded(item.get('start'), after.get('start'), runtime)):
            checked.append(interval)
    return checked


def overlaps(item, protected):
    return any(start < item['end'] and item['start'] < end for start, end in protected)


def exact_segments(value, context, protected, diagnostics, *, up_next=False):
    # Only player adapters may supply this envelope. It represents a server's prepared file timeline.
    if not isinstance(value, dict) or value.get('file') != context.file:
        return []
    runtime = value.get('runtime')
    if type(runtime) is not int or abs(runtime - context.runtime) > 1000 or not isinstance(value.get('segments'), list):
        return []
    entries = [row for row in value['segments'][:24] if isinstance(row, dict)]
    intervals = [(row.get('kind'), bounded(row.get('start'), row.get('end'), context.runtime)) for row in entries]
    blocked = protected + [interval for kind, interval in intervals if interval and kind in ('recap', 'story', 'post_credits')]
    valid = []
    for kind in ('intro', 'credits'):
        candidates = [item for label, interval in intervals if label == kind and
                      (item := marker(kind, interval, context.runtime, 'file', automatic=kind == 'intro', up_next=up_next)) and
                      not overlaps(item, blocked)]
        if item := single(candidates, kind, diagnostics):
            valid.append(item)
    return valid


def introdb(value, context, protected, diagnostics, *, up_next=False):
    if (value.get('imdb_id'), value.get('media_type'), value.get('season'), value.get('episode')) != (
            context.imdb, 'tv', context.season, context.episode) or value.get('is_movie') is not False:
        diagnostics.append('introdb_identity')
        return []

    def interval(name):
        row = value.get(name)
        return bounded(row.get('start_ms'), row.get('end_ms'), context.runtime) if isinstance(row, dict) else None

    post = interval('post_credits')
    blocked = protected + [entry for entry in (interval('recap'), post) if entry]
    found = []
    for name, kind in [('intro', 'intro'), ('outro', 'credits')]:
        if value.get('no_' + name) is True:
            diagnostics.append('introdb_no_' + name)
            continue
        row = value.get(name)
        confidence = row.get('confidence') if isinstance(row, dict) else None
        if type(confidence) not in (int, float) or not .75 <= confidence <= 1:
            continue
        item = marker(kind, interval(name), context.runtime, 'IntroDB', confidence=confidence, up_next=up_next)
        if not item or overlaps(item, blocked):
            continue
        # This endpoint has no edition/runtime field. Only show an external credits skip if its
        # upper bound corroborates a known post-credit start on the file's own chapter timeline.
        if kind == 'credits' and (post is None or not any(start == item['end'] == post[0] for start, _ in protected)):
            diagnostics.append('introdb_credits_unconfirmed')
            continue
        found.append(item)
    return found


def anime_identity(context):
    if not context.imdb or not context.series:
        return None
    with Path(__file__).with_name('orbit_anime_episodes.json').open(encoding='utf-8') as source:
        series = json.load(source).get(context.imdb, {})
    number = series.get('episodes', {}).get(f'{context.season}:{context.episode}')
    return (series['mal'], number) if number else None


def aniskip(value, runtime, protected, diagnostics, *, up_next=False):
    rows = value.get('results')
    if value.get('found') is not True or not isinstance(rows, list):
        return []
    options = {'intro': {}, 'credits': {}}
    blocked = list(protected)
    for row in rows[:80]:
        if not isinstance(row, dict) or not isinstance(row.get('interval'), dict):
            continue
        edition = milliseconds(row.get('episodeLength'))
        if edition is None or abs(edition - runtime) > 2000:
            continue
        section = row['interval']
        interval = bounded(milliseconds(section.get('startTime')), milliseconds(section.get('endTime')), runtime)
        if not interval:
            continue
        kind = row.get('skipType')
        if kind in ('mixed-op', 'mixed-ed', 'recap'):
            blocked.append(interval)
        else:
            kind = 'intro' if kind == 'op' else 'credits' if kind == 'ed' else None
            if kind and (item := marker(kind, interval, runtime, 'AniSkip', up_next=up_next)):
                options[kind][interval] = item
    return [item for kind, items in options.items() if
            (item := single([item for item in items.values() if not overlaps(item, blocked)], kind, diagnostics))]


def execute(request):
    context = PlaybackContext.parse(request['context'])
    if not context.seekable or not context.runtime or context.runtime > 86_400_000:
        return {'status': 'ready', 'markers': [], 'diagnostics': []}
    diagnostics = []
    up_next = context.series and request.get('upNext') is True
    chapters = request.get('chapters', [])
    protected = protected_chapters(chapters, context.runtime)
    exact = exact_segments(request.get('exactSegments'), context, protected, diagnostics, up_next=up_next)
    selected = {item['kind']: item for item in chapter_markers(chapters, context.runtime, diagnostics, up_next=up_next)}
    selected.update((item['kind'], item) for item in exact)
    combined = re.search(r'\bS\d+E\d+(?:\s*[-–]\s*|[ ._]*E)\d+\b', context.release, re.I)
    if request.get('remote') is True and context.series and context.imdb and len(selected) < 2 and not combined:
        headers = {'User-Agent': 'Orbit v' + request['version'], 'Accept': 'application/json'}
        anime = anime_identity(context)
        host, route, params = (ANISKIP, f'/v2/skip-times/{anime[0]}/{anime[1]}',
            {'types': ['op','ed','mixed-op','mixed-ed','recap'], 'episodeLength': context.runtime / 1000}) if anime else (
            INTRODB, '/segments', {'imdb_id': context.imdb, 'season': context.season, 'episode': context.episode})
        try:
            status, response, retry = api_json(host, route, headers, params)
            if status == 200:
                external = (aniskip(response, context.runtime, protected, diagnostics, up_next=up_next) if anime else
                            introdb(response, context, protected, diagnostics, up_next=up_next))
                for item in external:
                    old = selected.get(item['kind'])
                    if old and (abs(old['start'] - item['start']) > 2000 or abs(old['end'] - item['end']) > 2000):
                        diagnostics.append('alternate_' + item['kind'])
                    selected.setdefault(item['kind'], item)
            else:
                diagnostics.append('no_data' if status == 404 else 'rate_limited' if status == 429 else 'service_unavailable')
                if status == 429:
                    return {'status': 'ready', 'markers': list(selected.values()), 'diagnostics': diagnostics,
                            'retryAfter': retry if retry is not None else 60}
        except Unavailable:
            diagnostics.append('service_unavailable')
    return {'status': 'ready', 'markers': list(selected.values()), 'diagnostics': diagnostics}
