# Orbit render caller map

Base `c52b72bf42f84fd752c71c9db3dec3236d259f2b`. Callbacks are grouped under their enclosing activity member. Numbers refer to the call itself.

## android — 90 calls

 android/app/src/main/java/com/example/orbittv/MainActivity.kt

| Member | Lines |
|---|---|
| refreshStreamDashboard | 72 |
| watchingChanged | 176 |
| audioChanged | 279 |
| onActivityResult | 306, 327, 340, 382 |
| onCreate | 513, 530, 533 |
| onResume | 566 |
| onRestart | 602 |
| show | 733 |
| switch | 761 |
| onConfigurationChanged | 831 |
| driveSettings | 1547, 1555, 1594, 1605 |
| editDriveDashboard | 1629, 1635 |
| setup | 2166, 2171 |
| netflixChartRow | 2726, 2727 |
| openRankedTitle | 2805 |
| openDiscovery | 2963 |
| musicLibrary | 3079 |
| groups | 3144 |
| trackOptions | 3259 |
| reorderTrack | 3272 |
| details | 3588, 3593 |
| startupChoice | 3644 |
| preferences | 3768, 3792, 3815, 3830 |
| videoAudioSettings | 3894 |
| editVideoAudioLanguage | 3940 |
| pluginSettings | 3975, 3980, 3994, 4001 |
| jellyfinConnectDialog | 4036 |
| appearanceSettings | 4212, 4220, 4227, 4231 |
| glassMaterialSettings | 4270, 4291, 4303, 4316 |
| musicSyncPage | 4348, 4354, 4365 |
| pairMusicComputer | 4391 |
| refreshSyncedMusic | 4444 |
| browseTorBox | 4518, 4522 |
| loadSavedSeries | 4843 |
| loadCatalogueDetails | 4885, 4887 |
| connections | 5569 |
| searchFunctions | 5652 |
| torznabSearchMode | 5682, 5711 |
| youtubeSettings | 5816, 5831 |
| localDiscoveryEndpointDialog | 6034 |
| discoveryDialog | 6094 |
| synchronizationSettings | 6180 |
| bufferingSettings | 6246 |
| LinearLayout.preferenceChoice | 6301 |
| providerDialog | 6430 |
| orbitTransferDialog | 6452 |
| chooseDownloadFolder | 6494 |
| downloadsPage | 6529, 6558, 6559, 6564 |
| refreshDownloadProgress | 6591 |
| accentChoices | 6613 |
| nebulaControls | 6705, 6718, 6723 |
| visualizerOverlaySettings | 6775 |
| mediaRows | 6902, 6916, 6958 |

## fire-tv — 93 calls

 fire-tv/app/src/main/java/com/example/orbittv/MainActivity.kt

| Member | Lines |
|---|---|
| refreshStreamDashboard | 102 |
| watchingChanged | 235 |
| tvMusicRefresh | 268 |
| audioChanged | 361 |
| onActivityResult | 389, 410, 423, 465 |
| onCreate | 590, 608, 611 |
| onResume | 645 |
| onRestart | 694 |
| show | 1135 |
| switch | 1164 |
| onConfigurationChanged | 1234 |
| driveSettings | 2167, 2175, 2214, 2225 |
| editDriveDashboard | 2249, 2255 |
| setup | 3059, 3064 |
| netflixChartRow | 3788, 3789 |
| resolveRankedTitle | 3877, 3892 |
| openDiscovery | 4111 |
| musicLibrary | 4678 |
| groups | 4767 |
| trackOptions | 4885 |
| reorderTrack | 4898 |
| details | 5390, 5395 |
| startupChoice | 5469 |
| preferences | 5627, 5651, 5673, 5690 |
| videoAudioSettings | 5764 |
| editVideoAudioLanguage | 5810 |
| pluginSettings | 5845, 5850, 5864, 5871 |
| jellyfinConnectDialog | 5906 |
| appearanceSettings | 6087, 6095, 6102, 6106 |
| glassMaterialSettings | 6180, 6201, 6213, 6226 |
| musicSyncPage | 6258, 6264, 6276 |
| pairMusicComputer | 6310 |
| refreshSyncedMusic | 6427 |
| browseTorBox | 6532, 6536 |
| loadSavedSeries | 6866 |
| loadCatalogueDetails | 6900, 6910, 6912 |
| connections | 7724 |
| searchFunctions | 7808 |
| torznabSearchMode | 7838, 7867 |
| youtubeSettings | 7984, 7999 |
| localDiscoveryEndpointDialog | 8202 |
| discoveryDialog | 8262 |
| synchronizationSettings | 8348 |
| bufferingSettings | 8414 |
| LinearLayout.preferenceChoice | 8469 |
| providerDialog | 8598 |
| orbitTransferDialog | 8620 |
| chooseDownloadFolder | 8662 |
| downloadsPage | 8704, 8733, 8734, 8739 |
| refreshDownloadProgress | 8766 |
| accentChoices | 8788 |
| nebulaControls | 8892, 8905, 8910 |
| visualizerOverlaySettings | 8965 |
| mediaRows | 9119, 9133, 9178 |

## What each render replaces

Line pairs below use Android first and Fire TV second, in the base files above.

- Navigation calls show at 708–733 / 1105–1135. The render trace wrappers at 1651 / 2276 enter renderPage at 1660 / 2285. These also run on same-page refreshes, initial library delivery, configuration changes and changes to playback, settings or data.
- OrbitGlassScene, its motion underlay and the foreground host already survive at 442–477 / 543–584. The global layout and scroll observers also survive. Clearing both child trees at 1694–1695 / 2349–2350 discards the workspace and headers along with page content. The new outer column starts at 1736 / 2393.
- Floating dock and header listeners capture the scroller at 1870–1910 / 2588–2621. The mini-player slot starts at 1797 / 2481 and binds playback state at 6794 / 8984. Playback itself is external to the page. The wide music sidebar and top bar at 1976–2018 / 2848–2890 differ from the phone dock. The TV header at 2772 includes Navigation. The TV menu is a separate transient root.menus child at 2805.
- The page column, optional pinned search, scroll/list controls, adapters, cards, focus targets and artwork requests belong to the route. Rebuilding destroys native view state. Explicit scroll snapshots at 1639 / 2259 and list or pre-draw restore at 1845–1860 / 2537–2560 recover offsets, including TV row focus. TV captures focus at 2293 and guards the posted restoration by route and content identity at 2571–2579. The old view itself cannot stay focused after removal.
- The old adapter reference and pending artwork/color callbacks are reset at 1687–1698 / 2339–2353. Catalogue image requests clear on detach at 4767–4785 / 6790–6808. Logo targets at 5003 / 7076 and the TV grid at 4522–4533 lacked the same detach policy. Keeping an obsolete header listener or pageScroll reference can retain an entire old page.

## Reuse boundary

Standard layouts keep the outer column, workspace, header and its accent observers when section, layout, accent, material and motion preference match. Navigation selection, IME handling, page-specific mini-player state and search controls are rebound. The replacement content is populated off-window before attachment, preserving TV attach-time selection and the stale-focus guard. The old header layout listener is removed before binding the new scroller.

Configuration changes, mode transitions, setup, drive, fullscreen visualization, wide music with its page-selected sidebar, phone settings with its return header and TV routes without the navigation header retain the rebuild path. There is no page cache. No scroll recapture logic changed.
