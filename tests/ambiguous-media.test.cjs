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

test('The Office recognizes a matching year after S02E01', () => {
  assert.equal(match('The.Office.S02E01.2005.1080p.mkv', '', office), 3);
  assert.equal(match('S02E01.2005.mkv', 'The Office', office), 3);
});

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

test('conflicting episode suffix cannot verify even with supporting evidence', () => {
  const target = playbackLookup({...office, imdbId:'tt0386676'});
  assert.equal(match('The.Office.2005.S02E01.2001.tt0386676.mkv', '', {...target, year:undefined}), 0);
  for (const name of ['The.Office.S02E01.2001.tt0386676.mkv', 'The.Office.2005.S02E01.2001.mkv',
    'S02E01.2001.mkv', 'The.Office.S02E01.2005.2001.mkv']) {
    assert.equal(match(name, 'The Office (2005)', target), 0, name);
  }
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
