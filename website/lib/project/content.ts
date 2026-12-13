export const platforms = [
  {name:'Web', icon:'globe', status:'Available', detail:'Music, Stream, and visualizers in supported browsers.', href:'/app'},
  {name:'Linux', icon:'monitor', status:'Experimental', detail:'Ubuntu 26.04 AMD64 installer with sandboxed launch and local MPV playback tested in a virtual desktop.', href:'/downloads#linux'},
  {name:'Android', icon:'phone', status:'Beta', detail:'ARM64 and x86-64 beta builds for Android 14 or newer. Includes the separate Drive interface.'},
  {name:'Fire TV', icon:'tv', status:'Experimental', detail:'Preview 51 for supported ARMv7 Fire OS 8 test devices.', href:'/downloads#fire-tv'},
  {name:'iOS & iPadOS', icon:'tablet', status:'Experimental', detail:'Browser access and optional playback through the paired-computer relay.'},
  {name:'Windows', icon:'windows', status:'In development', detail:'Desktop release packaging and validation.'},
  {name:'Raspberry Pi', icon:'board', status:'Planned', detail:'A dedicated Linux ARM release and hardware playback testing.'},
] as const;

export const features = [
  {id:'music', name:'Music', icon:'music', copy:'Browse songs, albums, and artists. Build playlists, save favorites, and play music stored on your device.', evidence:'desktop-music'},
  {id:'stream', name:'Movies & TV', icon:'film', copy:'Browse cinematic title pages, pick up with Continue Watching, keep a watchlist, and select seasons and episodes.', evidence:'desktop-stream'},
  {id:'visualizers', name:'Visualizers', icon:'wave', copy:'Xbox, Oscilloscope, and Falling Lines turn your playback into a fullscreen experience. All three follow your theme and RGB settings.', evidence:'xbox'},
  {id:'themes', name:'Customization', icon:'palette', copy:'Make Orbit your own with accent colors, RGB, atmospheric backgrounds, responsive layouts, and graphics quality settings.', evidence:'settings'},
  {id:'drive', name:'Orbit Drive', icon:'car', copy:'An interface for Android tablets and aftermarket head units, with large controls, day and night appearance, and a dedicated portrait layout. Video is for parked or passenger use.', evidence:'drive'},
  {id:'servers', name:'Self-hosted media and relay', icon:'server', copy:'Host a personal library with Orbit’s local desktop server, pair a computer for remote playback, or connect to a compatible Jellyfin server.', href:'/about#client-and-server'},
  {id:'plugins', name:'Expandable plugins', icon:'puzzle', copy:'Enable the integrations you use. Linux beta builds accept signed local declarative packages, and the SDK documents the versioned plugin contract.', evidence:'plugins'},
] as const;

export const integrations = [
  {name:'Local library', group:'Network storage & local media', status:'Available', detail:'Browse local Orbit media through the bundled library adapter.', platforms:'Android · Linux'},
  {name:'Jellyfin', group:'Media servers', status:'Beta', detail:'Browse libraries and resume server media. Direct Play is verified on Android and Linux. Server transcoding was verified on Linux.', platforms:'Android · Linux'},
  {name:'Kodi Bridge', group:'Media servers', status:'Beta', detail:'Browse an existing Kodi library and send playback to that Kodi installation.', platforms:'Linux'},
  {name:'M3U & XMLTV', group:'IPTV', status:'Beta', detail:'Play authorized live channels from an M3U playlist and view current and upcoming XMLTV programmes.', platforms:'Linux'},
  {name:'Additional media adapters', group:'Media providers', status:'In development', detail:'Extend Orbit with compatible user-configured sources as adapters pass review.', platforms:'Platform review pending'},
  {name:'TMDB', group:'Metadata', status:'Available', detail:'Title, cast, season, episode, and artwork metadata where the catalogue supports it.', platforms:'Android · Linux · Web'},
  {name:'Music Sync', group:'Synchronization', status:'Beta', detail:'Pair Android with your Linux music library and save authorized tracks for offline playback.', platforms:'Android · Linux'},
  {name:'OpenSubtitles', group:'Subtitles', status:'Planned', detail:'Optional provider for finding compatible subtitle files.', platforms:'Platform review pending'},
  {name:'Network shares', group:'Network storage', status:'Planned', detail:'Browse configurable network shares as media sources.', platforms:'Platform review pending'},
  {name:'External casting', group:'Casting', status:'Planned', detail:'Send compatible media to supported external playback devices.', platforms:'Platform review pending'},
  {name:'Video engine extensions', group:'Playback extensions', status:'In development', detail:'Evaluate selectable video engines and supported playback formats.', platforms:'Android · Desktop'},
  {name:'Community themes', group:'Themes', status:'Planned', detail:'Share presets for the existing Orbit theme system.', platforms:'Platform review pending'},
] as const;

export const roadmap = [
  {status:'Available', items:[
    ['Personal media', 'Music libraries, movie and TV pages, watchlists, and Continue Watching.'],
    ['Interface customization', 'Themes, RGB, visualizers, and separate portrait and Drive layouts.'],
    ['Integration foundation', 'Bundled plugin manager and optional Jellyfin connections in verified Android and Linux beta builds.'],
    ['Linux Live TV', 'User-provided M3U playlists and XMLTV listings in beta builds.'],
  ]},
  {status:'In active development', items:[
    ['Performance and stability', 'Improve playback, section switching, and graphics on lower-powered devices.'],
    ['Cross-platform consistency', 'Keep visualizer behaviour, navigation, and playback presentation aligned.'],
    ['Plugin ecosystem', 'Expand provider migration and support repository discovery for signed packages.'],
    ['Orbit Server', 'Validate Windows desktop packaging and improve setup for the local server and paired-computer relay.'],
  ]},
  {status:'Experimental', items:[
    ['TV interface', 'Device and remote-control verification for the existing television layout.'],
    ['Apple browser playback', 'Compatibility testing for the web app and paired-computer playback.'],
  ]},
  {status:'Planned', items:[
    ['Playback extensions', 'Engine selection, picture-in-picture, skip intro, and seek preview thumbnails.'],
    ['Media across devices', 'Network storage, casting, and synchronized watch sessions.'],
    ['More platforms and themes', 'A Raspberry Pi build and shared community themes.'],
  ]},
] as const;

export const guides = [
  {id:'getting-started', title:'Getting started', copy:'Open the web player. Choose a theme and add local media, or skip the setup prompts and return to them in Settings.'},
  {id:'installation', title:'Installation', copy:'Choose a published package for your platform and processor on Downloads. Verify its SHA-256 checksum and follow the release notes for compatible updates and recovery.'},
  {id:'library', title:'Adding local media', copy:'Open Music → Library to select your files or an available media folder. In Stream, use the local video tools to open supported files.'},
  {id:'servers', title:'Connecting media servers', copy:'On Android or Linux, enable Jellyfin in Settings → Plugins. Add your server address, sign in with that server’s account, and open Stream → Media sources.'},
  {id:'hosting', title:'Hosting an Orbit server', copy:'In the Windows desktop build, add your media folders in the library and start the local host from the desktop server panel. The current host listens on the same PC. Use its TLS certificate setup before pairing a compatible local client.'},
  {id:'pairing', title:'Pairing a computer', copy:'In the hosted web player, open Settings → Connections and use its pairing flow. Approve the request in the desktop connector and leave the authorized computer online for relay playback. Review or revoke connections in Settings.'},
  {id:'network-storage', title:'Network storage', copy:'Orbit can open accessible files using its local file and folder tools. Dedicated browsing of network shares is on the roadmap.'},
  {id:'plugins', title:'Configuring plugins', copy:'Open Settings → Plugins in the Android or Linux beta. Review permissions before enabling an integration. Linux accepts signed local packages from publishers you trust.'},
  {id:'playback', title:'Playback engines', copy:'Orbit uses browser playback on Web and MPV for native video on Linux and Android. Selectable video engines are on the roadmap.'},
  {id:'appearance', title:'Themes and RGB', copy:'Open Settings → Appearance & RGB to set the accent, adjust background motion, and choose static or animated RGB.'},
  {id:'visualizers', title:'Using visualizers', copy:'Start a track, open Visualize, then use the waveform control to cycle through Xbox, Oscilloscope, and Falling Lines. Configure motion and fullscreen controls in Settings → Visualizers.'},
  {id:'drive', title:'Automotive interface', copy:'On Android, choose Drive under Interface settings. Use its large music controls while driving. Enter video or immersive entertainment when safely parked, or as a passenger.'},
  {id:'troubleshooting', title:'Troubleshooting', copy:'Try playing a known local file to isolate provider issues. Check your network and provider connection in Settings, and include the platform, version, and steps to reproduce when asking for help.'},
  {id:'building', title:'Building from source', copy:'The web checkout uses Node.js and Vinext. Follow the repository README for prerequisites, installation, and local D1/R2 preview settings when source access is available.'},
] as const;
