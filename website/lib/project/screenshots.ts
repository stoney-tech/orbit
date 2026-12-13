export type Screenshot = {id:string; title:string; platform:string; alt:string; width:number; height:number};

export const screenshots: Screenshot[] = [
  {id:'desktop-music', title:'Music dashboard', platform:'Linux desktop', width:1279, height:799, alt:'Music dashboard with an animated orb, recently played album, library sidebar, and playback bar.'},
  {id:'web-stream', title:'Stream dashboard', platform:'Web · Desktop', width:1280, height:720, alt:'Stream dashboard showing a featured demo movie, a content navigation sidebar, and Continue Watching.'},
  {id:'now-playing', title:'Music player', platform:'Web · Desktop', width:1320, height:902, alt:'Now Playing with square album artwork, a demo track, playback and volume sliders, and visualizer controls.'},
  {id:'desktop-stream', title:'Browse movies and TV', platform:'Linux desktop', width:1279, height:799, alt:'Stream catalogue with its search field and rows of demo movies and television series.'},
  {id:'movie', title:'Movie title page', platform:'Linux · Jellyfin', width:1360, height:900, alt:'The Jellyfin movie details for the demo film Orbit Test Signal in Orbit’s media source browser.'},
  {id:'episodes', title:'Television episodes', platform:'Android TV layout', width:1440, height:810, alt:'A series title page with a Season 2 selector and playable episode row.'},
  {id:'mobile', title:'Android mobile', platform:'Android phone', width:480, height:1000, alt:'The Music dashboard with a small orb, Shuffle play, and a compact Now Playing bar.'},
  {id:'portrait', title:'Regular Portrait Mode', platform:'Android tablet', width:716, height:1200, alt:'The regular portrait tablet dashboard with a warm theme accent and now playing controls.'},
  {id:'drive', title:'Drive Mode', platform:'Android · Automotive', width:675, height:1200, alt:'The separate Drive interface with large playback controls, an automotive sidebar, and a playlist.'},
  {id:'tv', title:'Television interface', platform:'Android · Experimental', width:1440, height:810, alt:'The TV music interface with a large orb, wide navigation and playback controls.'},
  {id:'xbox', title:'Xbox', platform:'Web visualizer', width:640, height:360, alt:'The Xbox visualizer forming luminous indigo tubes in a dark flowing tunnel.'},
  {id:'oscilloscope', title:'Oscilloscope', platform:'Linux visualizer', width:1440, height:810, alt:'Three waveform traces for music displayed against a dark background.'},
  {id:'falling-lines', title:'Falling Lines', platform:'Linux visualizer', width:1440, height:810, alt:'Layered audio-reactive lines moving diagonally through a dark scene.'},
  {id:'plugins', title:'Plugin manager', platform:'Android beta', width:675, height:1200, alt:'Orbit’s Android plugin settings showing its available integrations and their controls.'},
  {id:'settings', title:'Settings', platform:'Web', width:1440, height:974, alt:'Visualizer appearance settings with a live preview and fullscreen overlay options.'},
];
