const {test} = require('node:test');
const assert = require('node:assert/strict');
const {torBoxPlaybackMatch: match, playbackLookup, yearlessChoice} =
  require('../linux-release/work/orbit-ui-native/baseline/connector-video-match.cjs');

const dune = {title:'Dune', year:2021, multipleYears:true};
const office = {title:'The Office', year:2005, season:2, episode:1, multipleYears:true};
const doctor = {title:'Doctor Who', year:2005, season:2, episode:1, multipleYears:true};

// A complete one-file scan cannot disambiguate known remakes by itself.
for (const [lookup, filename] of [
  [dune, 'Dune.1080p.mkv'],
  [office, 'The.Office.S02E01.mkv'],
  [{...office, year:2001}, 'The.Office.S02E01.mkv'],
  [doctor, 'Doctor.Who.S02E01.mkv'],
  [{...doctor, year:undefined}, 'Doctor.Who.S02E01.mkv'],
]) {
  test(lookup.title + ' (' + (lookup.year ?? 'unknown year') + ') requires a choice without release evidence', () => {
    const confidence = match(filename, '', lookup);
    assert.equal(confidence, 1);
    assert.equal(yearlessChoice([{filename, confidence}], lookup, true), undefined);
  });
}

test('Dune (2021) excludes the earlier film and the sequel', () => {
  assert.equal(match('Dune.1984.1080p.mkv', '', dune), 0);
  assert.equal(match('Dune.Part.Two.2024.mkv', '', dune), 0);
  assert.equal(match('Dune.2021.1080p.mkv', '', dune), 3);
});

test('The Office distinguishes UK and US episodes by filename and season folder', () => {
  assert.equal(match('The.Office.2005.S02E01.mkv', '', office), 3);
  assert.equal(match('The.Office.2001.S02E01.mkv', '', office), 0);
  assert.equal(match('S02E01.mkv', 'The Office (2001)/Season 2', office), 0);
  assert.equal(match('The.Office.S02E01.mkv', 'The Office (2001)', office), 0);
  assert.equal(match('S02E01.mkv', 'The Office (2005)/Season 2', office), 2);
});

const rows = require('node:fs').readFileSync(require('node:path').join(__dirname, 'episode-matching.tsv'), 'utf8')
  .trim().split('\n').slice(1);
for (const row of rows) {
  const [title, year, season, episode, id, folder, filename, expected] = row.split('\t');
  const lookup = {title, year:+year, season:+season, episode:+episode, imdbId:id === '-' ? undefined : id};
  test('episode identity and final choice: ' + filename, () => {
    const confidence = match(filename, folder === '-' ? '' : folder, lookup);
    assert.equal(confidence >= 2 ? 'verified' : confidence ? 'possible' : 'reject', expected);
    if (confidence === 1) {
      assert.equal(yearlessChoice([{filename, confidence, bytes:500_000_000}], lookup, true), undefined);
    }
  });
}

const movies = require('node:fs').readFileSync(require('node:path').join(__dirname, 'movie-tags.tsv'), 'utf8');
for (const row of movies.trim().split('\n').slice(1)) {
  const [title, year, filename] = row.split('\t');
  test('movie tag preserves eligibility without verifying: ' + filename, () => {
    const lookup = {title, year:+year};
    const confidence = match(filename, '', lookup);
    assert.equal(confidence, 1);
    assert.ok(yearlessChoice([{filename, confidence, bytes:500_000_000}], lookup, true));
  });
}

test('Doctor Who distinguishes the original and revival in both directions', () => {
  assert.equal(match('Doctor.Who.1963.S02E01.mkv', '', doctor), 0);
  assert.equal(match('Doctor.Who.2005.S02E01.mkv', '', {...doctor, year:1963}), 0);
  assert.equal(match('Doctor.Who.2005.S02E01.mkv', '', doctor), 3);
});

test('embedded IMDb IDs distinguish same-name shows', () => {
  const us = playbackLookup({...office, imdbId:'tt0386676'});
  const revival = playbackLookup({...doctor, imdbId:'tt0436992'});
  assert.equal(match('The.Office.S02E01.tt0386676.mkv', '', us), 4);
  assert.equal(match('The.Office.S02E01.tt0290978.mkv', '', us), 0);
  assert.equal(match('Doctor.Who.S02E01.tt0436992.mkv', '', revival), 4);
});

test('episode title years neither verify nor reject', () => {
  for (const year of [2005, 1984, 2001]) {
    for (const title of [' - 1984', ' - 2001', '.Back.to.1984', '.2001.A.Space.Odyssey']) {
      const name = 'The.Office.S02E01' + title + '.1080p.mkv';
      assert.equal(match(name, '', {...office, year}), 1, name);
    }
  }
  assert.equal(match('The.Office.2005.S02E01 - 1984.mkv', '', office), 3);
  assert.equal(match('The.Office.S02E01 - 02.mkv', '', office), 0);
});

const sequels = require('node:fs').readFileSync(require('node:path').join(__dirname, 'movie-sequels.tsv'), 'utf8');
for (const row of sequels.trim().split('\n').slice(1)) {
  const [title, year, filename, expected] = row.split('\t');
  test('movie sequel and final choice: ' + filename, () => {
    const lookup = {title, year:+year};
    const confidence = match(filename, '', lookup);
    assert.equal(confidence > 1 ? 'verified' : confidence ? 'possible' : 'reject', expected);
    if (confidence === 1)
      assert.equal(yearlessChoice([{filename, confidence, bytes:500_000_000}], lookup, true), undefined);
  });
}
