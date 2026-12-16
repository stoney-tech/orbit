Review only, do not merge without owner approval. Ralph reviews before merge.

## Episode identity and movie eligibility

**The.Office.S02E01.2005.1080p ends as Possible and opens the picker.** A number after SxxExx could be the episode title. It cannot verify the series on its own, even with a technical tag. Keep that uncertainty through ranking, cached playback and deferred selection. A matching independent ID or an unambiguous series year before SxxExx can verify. A contradictory prefix year rejects. Conflicting ambiguous suffix evidence goes to the picker.

Port the Dune, The Office and Doctor Who fixtures from #10 on top of #27 and #31. Preserve the union of main's movie tags, including standalone WEB and Blu, split codec names and three- or four-digit p resolutions. Tags alone never verify a movie. Kotlin checks additional tags after the target title so a literal title such as Madame Web survives.

## Tests against main abb134f

| Suite | Passed main | Passed branch |
|---|---:|---:|
| Android | 98 | 103 |
| Fire TV | 126 | 131 |
| Mobile | 126 | 131 |
| Linux overlay | 89 | 90 |
| Linux release | 58 | 59 |
| Repository JS | 109 | 185 |
| Python | 19 | 25 |
| FFmpeg relay (baseline, source, overlay) | 3 | 3 |
| Total | 628 | 727 |

Failed, skipped and blocked were all zero on both runs. Local offline Gradle unit tests, Node tests, Python unittest discovery and FFmpeg fixtures. No live TorBox or physical-device validation.

## Full decision comparison

Shared inputs in tests/episode-matching.tsv and tests/movie-tags.tsv. Native groups Android, Fire TV and Mobile because all three produced identical results. Each comparison used one file of 500,000,000 bytes in a complete search. The target is the named title and episode, with folder and target IMDb ID shown where supplied.

- V = verified directly. A = initially possible, then selected automatically in scope. P = Possible through final selection, requiring the picker. R = rejected.
- E = eligible movie, initially Possible and selectable with independent scope evidence. **Zero Eligible → Reject across 34 tags × 5 variants.** Native 21 → 34 each, JS 27 → 34, Python 26 → 34.

### Episodes, controls and markers

| File | Target year / folder / target ID | Main native ×3 | Main JS | Main Python | New all 5 |
|---|---|---|---|---|---|
| `The.Office.S02E01.2005.1080p.mkv` | 2005 | A | A | A | P |
| `Show.S01E01.1917.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.1080p.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1999.Revisited.2005.mkv` | 1999 | A | A | P | P |
| `Show.1999.S01E01.2005.mkv` | 1999 | V | V | V | P |
| `Show.2005.S01E01.1999.1080p.mkv` | 2005 | V | V | V | P |
| `S01E01.(1999).mkv` | 1999 / Show | A | A | R | P |
| `Show.S01E01 - 1999.mkv` | 1999 | R | R | R | P |
| `The.Office.2005.S02E01.1080p.mkv` | 2005 | V | V | V | V |
| `The.Office.2001.S02E01.1080p.mkv` | 2005 | R | R | R | R |
| `The.Office.S02E01.1984.mkv` | 2005 | A | A | A | P |
| `The.Office.2005.S02E01 - 1984.mkv` | 2005 | R | R | R | V |
| `The.Office.S02E01.2005.tt0386676.mkv` | 2005 / tt0386676 | V | V | V | V |
| `The.Office.S02E01.2005.tt0290978.mkv` | 2005 / tt0386676 | R | R | R | R |
| `The.Office.S02E01-02.mkv` | 2005 | R | R | R | R |
| `Show.S01E01.1917.AV1.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.HDTV.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.HDR10.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.BDRip.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.1080i.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.WEB.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.Blu.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.4320p.mkv` | 1917 | A | A | A | P |
| `Show.S01E01.1917.360p.mkv` | 1917 | A | A | A | P |
| `S02E01.2005.mkv` | 2005 / The Office | A | A | R | P |
| `The.Office.S02E01.2001.tt0386676.mkv` | 2005 / The Office (2005) / tt0386676 | V | V | V | V |
| `The.Office.2005.S02E01.2001.mkv` | 2005 / The Office (2005) / tt0386676 | V | V | V | P |
| `S02E01.2001.mkv` | 2005 / The Office (2005) / tt0386676 | V | V | V | P |
| `The.Office.S02E01.2005.2001.mkv` | 2005 / The Office (2005) / tt0386676 | V | V | V | P |
| `The.Office.S02E01 - 1984.1080p.mkv` | 2005 | R | R | R | P |
| `The.Office.S02E01 - 2001.1080p.mkv` | 2005 | R | R | R | P |
| `Show.S01E01.1917.WEB-DL.mkv` | 1917 | A | A | A | P |

### Movie tags for Film (2021)

| File | Target year / folder / target ID | Main native ×3 | Main JS | Main Python | New all 5 |
|---|---|---|---|---|---|
| `Film.360p.mkv` | 2021 | R | E | E | E |
| `Film.480p.mkv` | 2021 | E | E | E | E |
| `Film.576p.mkv` | 2021 | E | E | E | E |
| `Film.720p.mkv` | 2021 | E | E | E | E |
| `Film.1080p.mkv` | 2021 | E | E | E | E |
| `Film.1080i.mkv` | 2021 | E | R | R | E |
| `Film.1440p.mkv` | 2021 | E | R | E | E |
| `Film.2160p.mkv` | 2021 | E | E | E | E |
| `Film.4320p.mkv` | 2021 | R | R | E | E |
| `Film.540p.mkv` | 2021 | R | R | E | E |
| `Film.4K.mkv` | 2021 | E | E | E | E |
| `Film.WEB.mkv` | 2021 | R | R | E | E |
| `Film.WEB-DL.mkv` | 2021 | E | E | E | E |
| `Film.WEBDL.mkv` | 2021 | E | E | E | E |
| `Film.WEBRip.mkv` | 2021 | E | E | E | E |
| `Film.WEB.Rip.mkv` | 2021 | R | E | E | E |
| `Film.Blu.mkv` | 2021 | R | R | E | E |
| `Film.Blu-Ray.mkv` | 2021 | E | E | E | E |
| `Film.BluRay.mkv` | 2021 | E | E | E | E |
| `Film.BDRip.mkv` | 2021 | E | E | R | E |
| `Film.BRRip.mkv` | 2021 | R | E | R | E |
| `Film.DVDRip.mkv` | 2021 | R | E | R | E |
| `Film.DVD.Rip.mkv` | 2021 | R | E | R | E |
| `Film.REMUX.mkv` | 2021 | E | E | E | E |
| `Film.HDTV.mkv` | 2021 | R | E | E | E |
| `Film.HEVC.mkv` | 2021 | E | E | E | E |
| `Film.AV1.mkv` | 2021 | R | E | E | E |
| `Film.HDR10.mkv` | 2021 | E | R | R | E |
| `Film.x264.mkv` | 2021 | E | E | E | E |
| `Film.x265.mkv` | 2021 | E | E | E | E |
| `Film.h264.mkv` | 2021 | E | E | E | E |
| `Film.h265.mkv` | 2021 | E | E | E | E |
| `Film.H.264.mkv` | 2021 | R | E | R | E |
| `Film.H.265.mkv` | 2021 | R | E | R | E |
