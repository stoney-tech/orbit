Review only, do not merge without owner approval. Ralph reviews before merge.

## Episode identity and movie eligibility

**The.Office.S02E01.2005.1080p ends as Possible and opens the picker.** A number after SxxExx could be the episode title. It cannot verify the series on its own, even with a technical tag. Keep that uncertainty through ranking, cached playback and deferred selection. A matching independent ID or an unambiguous series year before SxxExx can verify. A contradictory prefix year rejects. Conflicting ambiguous suffix evidence goes to the picker.

Port the Dune, The Office and Doctor Who fixtures from #10 on top of #27 and #31. Preserve the union of main's movie tags, including standalone WEB and Blu, split codec names and three- or four-digit p resolutions. Tags alone never verify a movie. Kotlin checks additional tags after the target title so a literal title such as Madame Web survives.

## ORB-QA-055 · Sequel recognition

Check the suffix after the requested title and skip technical tags before looking for sequel numbers or words. A year, ID, file size or single result cannot promote a suspected sequel to autoplay. Keep literal titles such as Film Part Two intact. Treat VI following a release tag as language metadata, but keep a leading VI or an explicit Part VI as sequel evidence.

All 13 reported tag + Part Two cases require the picker on all five variants. So does the yearless Film.1080i.Part.Two.mkv. Film.II.DVD.Rip.mkv and Film.III.WEB-DL.mkv reject.

## Tests against main abb134f

| Suite | Passed main | Passed branch |
|---|---:|---:|
| Android | 98 | 104 |
| Fire TV | 126 | 132 |
| Mobile | 126 | 132 |
| Linux overlay | 89 | 90 |
| Linux release | 58 | 59 |
| Repository JS | 109 | 276 |
| Python | 19 | 26 |
| FFmpeg relay (baseline, source, overlay) | 3 | 3 |
| Total | 628 | 822 |

Failed, skipped and blocked were zero for each suite. Offline Gradle unit tests, Node tests, Python unittest discovery and local FFmpeg fixtures. Live TorBox and physical devices remain untested.

## Decisions on main → branch

Each row uses one 500,000,000-byte file in a complete search. Inputs come from tests/episode-matching.tsv, tests/movie-tags.tsv and tests/movie-sequels.tsv. Each cell shows both versions. V means directly verified. E means initially Possible and then auto-selected with scope evidence. P means Possible through final selection, requiring the picker. R means rejected.

- **Sequels** — 55 of 63 filenames changed on each variant. Across 315 decisions, 161 V→P, 16 E→P, 98 R→P and 40 R→R. Zero directly verified or auto-selected.
- **Other movies** — 62 controls per variant, including 47 yearless tag cases. Zero E→P or E→R and zero V downgrades in 310 comparisons. 74 R→E across 21 filenames.
- **Episodes** — 129 of 160 decisions changed across 26 fixtures. The approved episode changes are separate from the movie eligibility check.

### Episodes, controls and markers

| Target | Folder | File | Android | Fire TV | Mobile | Linux JS | Python |
|---|---|---|---|---|---|---|---|
| The Office (2005) S02E01 | - | The.Office.S02E01.2005.1080p.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.1080p.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1999) S01E01 | - | Show.S01E01.1999.Revisited.2005.mkv | E→P | E→P | E→P | E→P | P→P |
| Show (1999) S01E01 | - | Show.1999.S01E01.2005.mkv | V→P | V→P | V→P | V→P | V→P |
| Show (2005) S01E01 | - | Show.2005.S01E01.1999.1080p.mkv | V→P | V→P | V→P | V→P | V→P |
| Show (1999) S01E01 | Show | S01E01.(1999).mkv | E→P | E→P | E→P | E→P | R→P |
| Show (1999) S01E01 | - | Show.S01E01 - 1999.mkv | R→P | R→P | R→P | R→P | R→P |
| The Office (2005) S02E01 | - | The.Office.2005.S02E01.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| The Office (2005) S02E01 | - | The.Office.2001.S02E01.1080p.mkv | R→R | R→R | R→R | R→R | R→R |
| The Office (2005) S02E01 | - | The.Office.S02E01.1984.mkv | E→P | E→P | E→P | E→P | E→P |
| The Office (2005) S02E01 | - | The.Office.2005.S02E01 - 1984.mkv | R→V | R→V | R→V | R→V | R→V |
| The Office (2005) S02E01 tt0386676 | - | The.Office.S02E01.2005.tt0386676.mkv | V→V | V→V | V→V | V→V | V→V |
| The Office (2005) S02E01 tt0386676 | - | The.Office.S02E01.2005.tt0290978.mkv | R→R | R→R | R→R | R→R | R→R |
| The Office (2005) S02E01 | - | The.Office.S02E01-02.mkv | R→R | R→R | R→R | R→R | R→R |
| Show (1917) S01E01 | - | Show.S01E01.1917.AV1.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.HDTV.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.HDR10.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.BDRip.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.1080i.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.WEB.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.Blu.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.4320p.mkv | E→P | E→P | E→P | E→P | E→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.360p.mkv | E→P | E→P | E→P | E→P | E→P |
| The Office (2005) S02E01 | The Office | S02E01.2005.mkv | E→P | E→P | E→P | E→P | R→P |
| The Office (2005) S02E01 tt0386676 | The Office (2005) | The.Office.S02E01.2001.tt0386676.mkv | V→V | V→V | V→V | V→V | V→V |
| The Office (2005) S02E01 tt0386676 | The Office (2005) | The.Office.2005.S02E01.2001.mkv | V→P | V→P | V→P | V→P | V→P |
| The Office (2005) S02E01 tt0386676 | The Office (2005) | S02E01.2001.mkv | V→P | V→P | V→P | V→P | V→P |
| The Office (2005) S02E01 tt0386676 | The Office (2005) | The.Office.S02E01.2005.2001.mkv | V→P | V→P | V→P | V→P | V→P |
| The Office (2005) S02E01 | - | The.Office.S02E01 - 1984.1080p.mkv | R→P | R→P | R→P | R→P | R→P |
| The Office (2005) S02E01 | - | The.Office.S02E01 - 2001.1080p.mkv | R→P | R→P | R→P | R→P | R→P |
| Show (1917) S01E01 | - | Show.S01E01.1917.WEB-DL.mkv | E→P | E→P | E→P | E→P | E→P |

### Non-sequel movies and technical tags

| Target | Folder | File | Android | Fire TV | Mobile | Linux JS | Python |
|---|---|---|---|---|---|---|---|
| Film (2021) | - | Film.360p.mkv | R→E | R→E | R→E | E→E | E→E |
| Film (2021) | - | Film.480p.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.576p.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.720p.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080i.mkv | E→E | E→E | E→E | R→E | R→E |
| Film (2021) | - | Film.1440p.mkv | E→E | E→E | E→E | R→E | E→E |
| Film (2021) | - | Film.2160p.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.4320p.mkv | R→E | R→E | R→E | R→E | E→E |
| Film (2021) | - | Film.540p.mkv | R→E | R→E | R→E | R→E | E→E |
| Film (2021) | - | Film.4K.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.WEB.mkv | R→E | R→E | R→E | R→E | E→E |
| Film (2021) | - | Film.WEB-DL.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.WEBDL.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.WEBRip.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.WEB.Rip.mkv | R→E | R→E | R→E | E→E | E→E |
| Film (2021) | - | Film.Blu.mkv | R→E | R→E | R→E | R→E | E→E |
| Film (2021) | - | Film.Blu-Ray.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.BluRay.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.BDRip.mkv | E→E | E→E | E→E | E→E | R→E |
| Film (2021) | - | Film.BRRip.mkv | R→E | R→E | R→E | E→E | R→E |
| Film (2021) | - | Film.DVDRip.mkv | R→E | R→E | R→E | E→E | R→E |
| Film (2021) | - | Film.DVD.Rip.mkv | R→E | R→E | R→E | E→E | R→E |
| Film (2021) | - | Film.REMUX.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.HDTV.mkv | R→E | R→E | R→E | E→E | E→E |
| Film (2021) | - | Film.HEVC.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.AV1.mkv | R→E | R→E | R→E | E→E | E→E |
| Film (2021) | - | Film.HDR10.mkv | E→E | E→E | E→E | R→E | R→E |
| Film (2021) | - | Film.x264.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.x265.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.h264.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.h265.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.H.264.mkv | R→E | R→E | R→E | E→E | R→E |
| Film (2021) | - | Film.H.265.mkv | R→E | R→E | R→E | E→E | R→E |
| Film (2021) | - | Film.DVD.mkv | R→E | R→E | R→E | R→E | R→E |
| Film (2021) | - | Film.DD5.1.mkv | R→E | R→E | R→E | R→E | R→E |
| Film (2021) | - | Film.DTS.mkv | R→E | R→E | R→E | R→E | R→E |
| Film (2021) | - | Film.DL.mkv | R→E | R→E | R→E | R→E | R→E |
| Film (2021) | - | Film.1080p.WEB-DL.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.DVD.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.DVDRip.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.BDRip.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.HDTV.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.DD5.1.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.DTS.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.DL.mkv | E→E | E→E | E→E | E→E | E→E |
| Film (2021) | - | Film.1080p.VI.mkv | E→E | E→E | E→E | E→E | E→E |
| Film Part Two (2021) | - | Film.Part.Two.2021.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| Film Chapter II (2021) | - | Film.Chapter.II.2021.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| Film 2 (2021) | - | Film.2.2021.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| Film Two (2021) | - | Film.Two.2021.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| Film II (2021) | - | Film.II.2021.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| One Film (2021) | - | One.Film.2021.1080p.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.WEB-DL.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.DVD.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.DVDRip.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.BDRip.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.HDTV.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.DD5.1.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.DTS.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.DL.mkv | V→V | V→V | V→V | V→V | V→V |
| Film (2021) | - | Film.2021.1080p.VI.mkv | V→V | V→V | V→V | V→V | V→V |

### Sequels for the original film

| Target | Folder | File | Android | Fire TV | Mobile | Linux JS | Python |
|---|---|---|---|---|---|---|---|
| Film (2021) | - | Film.360p.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | V→P |
| Film (2021) | - | Film.480p.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.576p.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.720p.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.1080p.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.1080i.Part.Two.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1440p.Part.Two.2021.mkv | V→P | V→P | V→P | R→P | V→P |
| Film (2021) | - | Film.2160p.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.4320p.Part.Two.2021.mkv | R→P | R→P | R→P | R→P | V→P |
| Film (2021) | - | Film.540p.Part.Two.2021.mkv | R→P | R→P | R→P | R→P | V→P |
| Film (2021) | - | Film.4K.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.WEB.Part.Two.2021.mkv | R→P | R→P | R→P | R→P | V→P |
| Film (2021) | - | Film.WEB-DL.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.WEBDL.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.WEBRip.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.WEB.Rip.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | V→P |
| Film (2021) | - | Film.Blu.Part.Two.2021.mkv | R→P | R→P | R→P | R→P | V→P |
| Film (2021) | - | Film.Blu-Ray.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.BluRay.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.BDRip.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | R→P |
| Film (2021) | - | Film.BRRip.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | R→P |
| Film (2021) | - | Film.DVDRip.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | R→P |
| Film (2021) | - | Film.DVD.Rip.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | R→P |
| Film (2021) | - | Film.REMUX.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.HDTV.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | V→P |
| Film (2021) | - | Film.HEVC.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.AV1.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | V→P |
| Film (2021) | - | Film.HDR10.Part.Two.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.x264.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.x265.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.h264.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.h265.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.H.264.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | R→P |
| Film (2021) | - | Film.H.265.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | R→P |
| Film (2021) | - | Film.1080i.Part.2.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Part.II.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Chapter.Three.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Chapter.4.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Chapter.IV.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Two.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.2.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.II.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Volume.Three.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Part.Twenty.One.2021.mkv | V→P | V→P | V→P | R→P | R→P |
| Film (2021) | - | Film.1080i.Part.Two.mkv | E→P | E→P | E→P | R→P | R→P |
| Film (2021) | - | Film.2021.1080i.Part.Two.mkv | V→P | V→P | V→P | V→P | R→P |
| Film (2021) | - | Film.1080i.Part.Two.2020.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.2021.Part.II.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.Part.Two.2021.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.II.DVD.Rip.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.III.WEB-DL.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.VI.WEB-DL.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.Part.Two.DVD.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.Chapter.IV.DTS.mkv | R→R | R→R | R→R | R→R | R→R |
| Film (2021) | - | Film.1080p.Part.VI.DVD.mkv | E→P | E→P | E→P | R→P | R→P |
| Film (2021) | - | Film.1080p.III.WEB-DL.mkv | E→P | E→P | E→P | E→P | E→P |
| Film (2021) | - | Film.DVD.Rip.II.2021.mkv | R→P | R→P | R→P | V→P | R→P |
| Film (2021) | - | Film.WEB-DL.Part.Two.2021.mkv | V→P | V→P | V→P | V→P | V→P |
| Film (2021) | - | Film.DD5.1.Chapter.IV.2021.mkv | R→P | R→P | R→P | R→P | R→P |
| Film (2021) | - | Film.DTS.III.2021.mkv | R→P | R→P | R→P | R→P | R→P |
| Film (2021) | - | Film.HDTV.Part.Two.2021.mkv | R→P | R→P | R→P | V→P | V→P |
| Film (2021) | - | Film.1080p.DL.Part.Two.mkv | E→P | E→P | E→P | E→P | E→P |
| Film (2021) | - | Film.1080i.Part.Two.2021.tt0123456.mkv | V→P | V→P | V→P | R→P | R→P |
