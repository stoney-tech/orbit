const $=id=>document.getElementById(id),metadata=new Map();let files=[],playing='';
const isAudio=file=>/\.(mp3|m4a|flac|wav|ogg|opus|aac|wma)$/i.test(file.name);
function showScreen(id){for(const key of ['dashboard','settings','library','nowplaying'])$(key).hidden=key!==id;document.body.dataset.screen=id;if(id==='nowplaying'&&typeof wakePlayerControls==='function')wakePlayerControls();}
function home(){document.querySelector('#personal-nav button')?.click();}
function navigateBack(){const dialog=document.querySelector('dialog[open]');if(dialog)return dialog.close();if(document.fullscreenElement)return document.exitFullscreen();home();}
function renderSettings(){}
function renderFiles(){home();}
document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();navigateBack();}});
