# Orbit UI consistency

This is the current UI record for the maintained Orbit clients. Later notes belong here.

## Reference map

Phone mockups are the styling source of truth: frosted translucent panels and pills, soft blur, a light specular rim, depth over the aurora, and an emerald or violet glow on the active or focused control. Layouts stay as they are except for small spacing, alignment, and sizing tweaks. The buffering and “finding source” graphic stays as it is, with no caption.

| Screen | Platform | Reference | States worth matching | Approved difference |
| --- | --- | --- | --- | --- |
| Music Now Playing | Phone | Owner phone mockup (aurora, glass transport pill, teal progress) | Playing, queue, visualizer entry | Phone layout, not the website sidebar |
| Music library | Phone | Owner phone mockup (Music/Stream pill, album tabs, mini player, bottom nav) | Albums tab active, mini player | Phone nav items differ from the browser app |
| Stream search | Phone | Owner phone mockup (search field, All/Series/Movies chips, title cards, Finding source card) | Empty query, results, in-progress source lookup | Do not restyle the finding graphic |
| Stream connections | Phone | Owner phone mockup (provider rows, status dots, Orion key) | Ready, configuration required, disabled | Row structure is the phone settings layout |
| Appearance | Phone | Owner phone mockup | Emerald, Violet, and Midnight; RGB and background chips | Violet recolors toggles, sliders, and the selected chip |
| Orbit Drive Now Playing | Phone portrait, Drive | Owner Drive mockup | Parked music controls | Ignore the iOS screenshot-editor chrome. Drive keeps its own control set |
| Stream library | Tablet, web, desktop | Owner wide mockup (glass sidebar, hero, Continue watching, Recently added) | Home with a featured title | Wide layout, not the phone bottom nav |
| Title detail | Wide, violet theme | Owner Afterlight mockup | Resume, season menu, focused episode | Violet is a theme variant, not the default |
| Settings playback | Desktop and TV | Owner playback mockup | Quality radios, audio, accessibility | Sub-navigation stays with the wide settings layout |
| Stream player chrome | Wide player | Owner player mockup | Controls visible, skip intro | Style only. Playback behavior stays |
| TV and landscape Now Playing | TV | Earlier owner waveform mockup (smooth glass waveform is primary; pixel visualizer is a variant) | Playing | TV layout, not the phone stack |
| Fire TV music, library, stream, series | Fire TV | Comparison-board left column (supplied mockups) | Those four screens | Lab captures in the other columns are baselines, not targets |
| Ambient plates | All | Owner aurora stills and the four-minute plate reel | Green, teal, violet, and other colorways | Plates are backgrounds, not screens |
| Liquid Glass material | All | iOS system still (context menu) and videos 1–5 and 7–8 | Blur, rim, radius, tint, dialogs | Inspiration only. Do not copy iOS content or controls |

Videos from the second set, classified from extracted frames:

| Video | What the frames show | Classification |
| --- | --- | --- |
| 1 | iOS Control Center, home screen, and a tinted-icon sheet. Recording indicator is iOS chrome | Material reference, not an Orbit screen |
| 2 | iOS Control Center, brightness and volume, mini player | Material reference |
| 3 | Same Control Center, shorter | Material reference |
| 4 | iOS system Now Playing card | Material reference for a glass player card. The track is not Orbit content |
| 5 | Control Center with a red tint, then App Library | Material reference |
| 6 | A message thread about shared glass and keeping layouts | Not a UI reference and not an app capture |
| 7 | Control Center, then a Focus list of frosted rows | Material reference |
| 8 | Connectivity rows and a frosted dialog | Material reference for rows and dialogs |

None of those eight videos is an Orbit aurora mockup or a capture of the live blue app. The earlier TV photos (visualizer menu, categories, posters, search, Clayface, source-selection dialog) are current-state captures of the older blue theme.

## Clients

| Client | Version in this tree | Build | Rendered here |
| --- | --- | --- | --- |
| Public website and browser app | Site package 0.1.0, player at `/app`, `/music`, `/stream`, `/settings` | `npm run install:ci` then `npm run dev` from `website` (Node 22 in this VM; the doc asks for Node 24) | Yes, loopback preview |
| Android phone and tablet | 1.9.18-beta.18, version code 45 | SDK 37, JDK 25, staged native libraries | No. This VM has JDK 21 and no Android SDK. Source accent is already `#62dfbf` |
| Fire TV | 1.9.17-firetv-preview.51, version code 28 | Same native toolchain, `assembleFireTvDebug` | No device and no SDK |
| Orbit Drive | Inside the Android and Fire TV trees | Same as those apps | Not rendered |
| Linux desktop | 1.5.3-beta.1.stability.3 installer; overlay in `linux-overlay` | Needs the npm companion and Electron | Not built here |
| PS4 | Not in this repository | None | No |

## Aurora and active glass

The hosted background draws slow teal and violet ribbons from the existing live accent (`--orbit-live-accent` in `website/app/glass/live-accent.ts`, falling back to the theme accent). Active pills use that same accent as a translucent fill with white text. Primary actions stay filled. Reduced motion holds the ribbons still, and the existing RGB clock already stops cycling when motion is off.

## Third pass on the same branch

Album art, the Now Playing transport, the phone mini-player progress, search-result cards, the source-search cancel control, the desktop stream sidebar, Appearance circles and switch rows, and provider key forms use the same frosted surfaces. The finding-source spinner is unchanged.

## Second pass on the same branch

Floating bottom bars, segmented library tabs, search fields, sidebar active rows, and the Now Playing transport use the same frosted pill treatment. Violet `#9a7dff` is an accent preset, and the Appearance checkbox uses a shared switch. Provider and stream-home rows use the shared glass row.

## This change

Default Dark Glass now uses the existing Emerald accent `#65e7c5`, with green-black surfaces and the existing purple secondary. Music, Stream, settings, and the video control bar use the shared frosted fill, blur, rim, and emerald active pill. Screen structure is unchanged. Indigo, Amber, Rose, Light, and Midnight remain available. Midnight keeps its blue accent.

## Still open

- Full-bleed aurora plates are not the website background. The live background is still the orbit field, now tinted emerald.
- Phone navigation labels (Library, Search, Favorites, Settings) are not the browser app’s Home, Search, Library. That layout stays.
- Appearance still offers the current style and accent controls, not the three phone swatches Emerald, Violet, and Midnight.
- Violet as a full theme variant is not the default.
- Fire TV, Android, Drive, Linux, and PS4 were not rendered. Native accent is already teal; the installed TV photos are an older blue session.
- Settings section names still scroll horizontally on a narrow phone. Wrapping them would rearrange that bar, so it was left.
- Player, title-detail, and connection rows picked up tokens only. Their inner layout was not rebuilt to the mockups.
- Independent review on a phone, a tablet, a TV, and Drive is still required. Nothing was published or installed.
