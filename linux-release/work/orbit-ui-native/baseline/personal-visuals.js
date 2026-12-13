(()=>{
 const modes={xbox:'Xbox',oscilloscope:'Oscilloscope',lines:'Falling Lines'};
 const names=Object.keys(modes);
 const validMode=value=>names.includes(value)?value:value==='Oscilloscope'?'oscilloscope':value==='Falling Lines'||value==='Flowing lines'?'lines':'xbox';
 let mode=validMode(localStorage.getItem('orbit-visualizer')),sensitivity=Number(localStorage.getItem('orbit-sensitivity'))||1,hue=Number(localStorage.getItem('orbit-hue'))||225;
 sensitivity=Math.max(.2,Math.min(3,sensitivity));hue=Math.max(0,Math.min(359,hue));
 const canvas=document.getElementById('visualizer'),context=canvas.getContext('2d');const spectrum=new Uint8Array(512),wave=new Uint8Array(1024);wave.fill(128);let history=[],last=0,bass=0,level=0,phase=0;
 const panel=document.createElement('section');panel.className='settings-panel';const title=document.createElement('h2');title.textContent='Appearance · Visualizers';panel.append(title);
 const selector=document.createElement('select');selector.setAttribute('aria-label','Music visualizer');names.forEach(n=>selector.add(new Option(modes[n],n)));selector.value=mode;
 function apply(){const h=hue/60,c=.595,x=c*(1-Math.abs(h%2-1)),m=.3525;const rgb=(h<1?[c,x,0]:h<2?[x,c,0]:h<3?[0,c,x]:h<4?[0,x,c]:h<5?[x,0,c]:[c,0,x]).map(v=>Math.round((v+m)*255));document.body.style.setProperty('--accent-rgb',rgb.join(','));document.body.dataset.themeHue=String(hue);document.body.style.setProperty('--accent',`hsl(${hue} 85% 65%)`);localStorage.setItem('orbit-visualizer',mode);localStorage.setItem('orbit-sensitivity',String(sensitivity));localStorage.setItem('orbit-hue',String(hue));canvas.dataset.mode=mode;}
 
 let artistThemes={};try{artistThemes=JSON.parse(localStorage.getItem('orbit-artist-themes')||'{}');}catch{}let autoArtist=localStorage.getItem('orbit-auto-artist')==='true';
 const autoLabel=document.createElement('label'),autoInput=document.createElement('input');autoInput.type='checkbox';autoInput.checked=autoArtist;autoInput.onchange=()=>{autoArtist=autoInput.checked;localStorage.setItem('orbit-auto-artist',String(autoArtist));};autoLabel.append(autoInput,'Automatic artist themes');panel.append(autoLabel);
 const saveArtist=document.createElement('button');saveArtist.textContent='Save theme for current artist';saveArtist.className='folder-button';saveArtist.onclick=()=>{const artist=metadata.get(playing)?.artist;if(!artist)return;artistThemes[artist.toLowerCase()]={hue,mode};localStorage.setItem('orbit-artist-themes',JSON.stringify(artistThemes));};panel.append(saveArtist);
 musicPlayer.addEventListener('loadedmetadata',()=>{if(!autoArtist)return;const artist=metadata.get(playing)?.artist;if(!artist)return;const saved=artistThemes[artist.toLowerCase()];let hash=0;for(const character of artist.toLowerCase())hash=(hash*31+character.charCodeAt(0))>>>0;hue=Number.isFinite(saved?.hue)?Math.max(0,Math.min(359,saved.hue)):hash%360;mode=saved?.mode?validMode(saved.mode):names[hash%names.length];selector.value=mode;history=[];apply();});
 selector.onchange=()=>{mode=selector.value;history=[];apply();};panel.append(selector);
 function slider(label,min,max,step,value,change){const row=document.createElement('label');row.textContent=label;const input=document.createElement('input');input.type='range';Object.assign(input,{min,max,step,value});input.oninput=()=>{change(Number(input.value));apply();};row.append(input);panel.append(row);}
 slider('Sensitivity',.2,3,.1,sensitivity,v=>sensitivity=v);slider('Accent color',0,359,1,hue,v=>hue=v);document.getElementById('settings-status').before(panel);
 document.getElementById('player-visualize').onclick=()=>{mode=names[(names.indexOf(mode)+1)%names.length];selector.value=mode;history=[];apply();};
 musicPlayer.addEventListener('play',()=>document.getElementById('nowplaying').classList.add('is-playing'));musicPlayer.addEventListener('pause',()=>document.getElementById('nowplaying').classList.remove('is-playing'));
 const color=(shift=0,alpha=1)=>`hsla(${(hue+shift)%360} 90% 65% / ${alpha})`;
 function frame(time){requestAnimationFrame(frame);if(document.hidden||document.getElementById('nowplaying').hidden||canvas.hidden||time-last<33)return;last=time;
  const rect=canvas.getBoundingClientRect(),scale=Math.min(devicePixelRatio||1,1.25);const width=Math.max(1,Math.round(rect.width*scale)),height=Math.max(1,Math.round(rect.height*scale));if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;history=[];}
  if(typeof analyser==='undefined'||!analyser||musicPlayer.paused||musicPlayer.ended){spectrum.fill(0);wave.fill(128);}else{analyser.getByteFrequencyData(spectrum);analyser.getByteTimeDomainData(wave);}
  let energy=0,low=0;for(let i=0;i<spectrum.length;i++)energy+=spectrum[i]/255;for(let i=1;i<10;i++)low+=spectrum[i]/255;
  level+=(Math.min(1,energy/spectrum.length*sensitivity*2)-level)*.15;bass+=(Math.min(1,low/9*sensitivity)-bass)*.2;phase+=level*.035;
  Object.assign(canvas.dataset,{engine:'canvas',level:level.toFixed(3),bass:bass.toFixed(3)});context.fillStyle='#080b16';context.fillRect(0,0,width,height);context.strokeStyle=color();context.fillStyle=color();context.lineWidth=2*scale;
  const line=points=>{context.beginPath();points.forEach(([x,y],i)=>i?context.lineTo(x,y):context.moveTo(x,y));context.stroke();};
  const centerX=width/2,centerY=height/2,unit=Math.min(width,height);
  if(mode==='oscilloscope'){
   line(Array.from(wave,(value,i)=>[i/(wave.length-1)*width,centerY+(value-128)/128*height*.35*sensitivity]));
  }else if(mode==='lines'){
   if(!musicPlayer.paused){history.unshift(wave.slice());history.length=Math.min(18,history.length);}
   for(let row=history.length-1;row>=0;row--){
    context.strokeStyle=color(row*5,.8-row*.035);
    line(Array.from(history[row].filter((_,i)=>i%4===0),(value,i)=>[
     i/255*width,height*(.2+row*.04)+(value-128)/128*height*.13*sensitivity
    ]));
   }
  }else{
   for(let row=0;row<10;row++){
    context.strokeStyle=color(row*6,.65);
    line(Array.from({length:121},(_,i)=>{
     const angle=i/120*Math.PI*2;
     const radius=unit*(.05+row*.025)*(1+.18*Math.sin(angle*3+phase+row*.24)+bass*.4);
     return [centerX+Math.cos(angle)*radius,centerY+Math.sin(angle)*radius];
    }));
   }
  }
 }
 apply();requestAnimationFrame(frame);
})();
