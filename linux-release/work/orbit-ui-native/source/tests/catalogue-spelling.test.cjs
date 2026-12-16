const assert = require('node:assert/strict');
const {test} = require('node:test');
const {parse, rank, retryTerm, suggestions} = require('../renderer/catalogue-spelling.cjs');

const title = (id, name, year = 2023, series = true, aliases = []) => ({id, name, year, series, aliases});
const ranked = (query, ...items) => rank(parse(query), items.map(item => ({
  key: item.id, title: item.name, year: item.year, series: item.series, aliases: item.aliases, value: item,
  season: item.season, episode: item.episode,
})));
const suggested = (query, ...items) => suggestions(ranked(query, ...items));

test('typo operations preserve the same catalogue record', () => {
  const silo = title('tv:1', 'Silo');
  for (const input of ['Sillo', 'Siol', 'Islo', 'Sioo']) {
    const [match] = ranked(input, silo);
    assert.equal(match.distance, 1, input);
    assert.equal(match.exact, false, input);
    assert.equal(suggested(input, silo)[0], silo, input);
  }
  const afterlight = title('tv:2', 'Afterlight', 2026);
  assert.equal(suggested('Afterlght', afterlight)[0], afterlight);
});

test('exact normalization comes first and suppresses corrections', () => {
  const near = title('tv:1', 'Silo');
  const exact = title('movie:2', 'Sillo', 2019, false);
  const ranks = ranked(' SiLLO ', near, exact);
  assert.deepEqual(ranks.map(row => row.value), [exact, near]);
  assert.deepEqual(ranks.map(row => row.exact), [true, false]);
  assert.deepEqual(suggestions(ranks), []);
  assert.equal(ranked('  AMeLie-le    film  ', title('movie:3', 'Amélie : Le Film', 2001, false))[0].exact, true);
  assert.equal(ranked('Spider Man', title('movie:4', 'Spider-Man', 2002, false))[0].exact, true);
});

test('explicit and ambiguous years keep distinct releases', () => {
  const first = title('movie:1', 'Well Spring', 2022, false);
  const second = title('movie:2', 'Well Spring', 2026, false);
  const unknown = title('movie:3', 'Well Spring', null, false);
  assert.deepEqual(suggested('Well Springg', first, second, unknown), [first, second, unknown]);
  assert.deepEqual(suggested('Well Springg (2022)', first, second, unknown), [first]);
  assert.deepEqual(suggested('Well Springg 2026', first, second, unknown), [second]);
  const runner = title('movie:4', 'Blade Runner 2049', 2017, false);
  assert.equal(ranked('Blade Runner 2049', runner)[0].exact, true);
  assert.equal(suggested('Blade Runer 2049', runner)[0], runner);
  assert.deepEqual(ranked('Blade Runner 2048', runner), []);
});

test('original text and explicit season and episode are retained', () => {
  const original = '  Sillo   (2023) S02E04  ';
  const query = parse(original);
  assert.equal(query.original, original);
  assert.equal(query.providerTerm, 'Sillo');
  assert.deepEqual([query.year, query.season, query.episode], [2023, 2, 4]);
  for (const input of ['Sillo 2x4 (2023)', 'Sillo Season 2 Episode 4 2023']) {
    const reordered = parse(input);
    assert.deepEqual([reordered.year, reordered.season, reordered.episode], [2023, 2, 4]);
  }
  const film = title('movie:1', 'Silo', 2023, false);
  const wrongYear = title('tv:2', 'Silo', 2022);
  const series = title('tv:3', 'Silo');
  const wrongEpisode = {...title('tv:4', 'Silo'), season: 2, episode: 5};
  const exactEpisode = {...title('tv:5', 'Silo'), season: 2, episode: 4};
  assert.deepEqual(suggested(original, film, wrongYear, series, wrongEpisode, exactEpisode), [series, exactEpisode]);
});

test('verified aliases keep the anime title type and episode', () => {
  const series = title('tv:1', 'Demon Slayer: Kimetsu no Yaiba', 2019, true, ['Kimetsu no Yaiba', '鬼滅の刃']);
  const film = title('movie:2', 'Demon Slayer', 2020, false, ['Kimetsu no Yaiba']);
  assert.equal(ranked('Kimetsu no Yaiba S03E11', film, series)[0].value, series);
  assert.equal(suggested('Kimestu no Yaiba S03E11', film, series)[0], series);
  assert.equal(ranked('鬼滅の刃', series)[0].exact, true);
  const query = parse('Kimestu no Yaiba S03E11');
  assert.deepEqual([query.season, query.episode], [3, 11]);
});

test('short and unrelated inputs, changed title numbers and edition changes are rejected', () => {
  const silo = title('tv:1', 'Silo');
  for (const input of ['Si', 'Slo', 'Milo', 'Mountain', 'tt1234567']) assert.deepEqual(suggested(input, silo), []);
  assert.deepEqual(suggested('29 Years Later', title('movie:2', '28 Years Later', 2025, false)), []);
  assert.deepEqual(suggested('It Chapter III', title('movie:3', 'It Chapter II', 2019, false)), []);
  assert.deepEqual(suggested('Dune Part One', title('movie:4', 'Dune Part Two', 2024, false)), []);
  assert.deepEqual(suggested('Final Fantasy XIV', title('series:5', 'Final Fantasy XVI')), []);
});

test('one optional evidence-based retry and three suggestions at most', () => {
  const retry = input => retryTerm(parse(input));
  assert.equal(retry('Sillo (2023) S02E04'), 'silo');
  assert.equal(retry('The Goood Place'), 'the good place');
  assert.equal(retry('Spider-Man'), 'spider man');
  assert.equal(retry('Well Spring 2022'), 'well spring');
  assert.equal(retry('Well Springg 2022'), 'well spring');
  for (const input of ['Siol', 'Slo', 'tt1234567', 'Sillo Sceen', 'A B C']) assert.equal(retry(input), null);
  const alternatives = Array.from({length: 5}, (_, index) => title(String(index + 1), 'Sillo', 2021 + index));
  assert.deepEqual(suggested('Silllo', ...alternatives).map(item => item.id), ['1', '2', '3']);
});

test('a series or partial coordinates cannot establish an exact episode', () => {
  const series = title('tv:5', 'Silo');
  const query = 'Silo S02E04';
  assert.equal(ranked(query, series)[0].exact, false);
  assert.equal(ranked(query, {...series,season:2})[0].exact, false);
  assert.equal(ranked(query, {...series,season:2,episode:4})[0].exact, true);
  assert.deepEqual(ranked(query, {...series,season:1,episode:4}), []);
});
