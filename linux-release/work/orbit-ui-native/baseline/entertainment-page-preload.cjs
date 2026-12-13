const {ipcRenderer}=require('electron');

window.addEventListener('auxclick',event=>{
 if(!event.isTrusted||![3,4].includes(event.button))return;
 event.preventDefault();
 ipcRenderer.send('orbit-browser-mouse',event.button===3?'back':'forward');
},true);

// A pointer sends native clicks so embedded video frames receive the same input.
let cursor;
let x=0,y=0,previous=[],padIndex=-1,lastMove=0;
function updateCursor(){
 if(!cursor?.isConnected){
  cursor=document.createElement('div');
  cursor.setAttribute('aria-hidden','true');
  cursor.style.cssText='position:fixed!important;z-index:2147483647!important;width:16px!important;height:16px!important;box-sizing:border-box!important;border:2px solid white!important;border-radius:50%!important;background:#111a!important;box-shadow:0 0 0 2px #111a!important;pointer-events:none!important';
  document.documentElement.appendChild(cursor);
 }
 cursor.style.left=(x-8)+'px';
 cursor.style.top=(y-8)+'px';
 lastMove=Date.now();
}
setInterval(()=>{
 const pad=[...navigator.getGamepads?.()??[]].find(candidate=>candidate?.connected);
 if(!pad){cursor?.remove();previous=[];padIndex=-1;return;}
 const buttons=pad.buttons.map(button=>button.pressed);
 if(padIndex!==pad.index){previous=[];padIndex=pad.index;}
 if(document.hidden||!document.hasFocus()){previous=buttons;return;}
 const press=index=>buttons[index]&&!previous[index];
 const axis=index=>Math.abs(pad.axes[index]??0)>.27?pad.axes[index]:0;
 const dx=axis(2)||axis(0)||(buttons[15]?1:buttons[14]?-1:0);
 const dy=axis(3)||axis(1)||(buttons[13]?1:buttons[12]?-1:0);
 if(dx||dy||press(0)){
  if(!cursor?.isConnected){x=innerWidth/2;y=innerHeight/2;}
  x=Math.round(Math.max(0,Math.min(innerWidth-1,x+dx*18)));
  y=Math.round(Math.max(0,Math.min(innerHeight-1,y+dy*18)));
  updateCursor();
  ipcRenderer.send('orbit-browser-controller',press(0)?'click':'move',x,y);
 }
 if(press(1)||press(9)||press(16))ipcRenderer.send('orbit-browser-controller','back');
 if(cursor?.isConnected&&Date.now()-lastMove>2600)cursor.remove();
 const triggers=(pad.buttons[7]?.value??0)-(pad.buttons[6]?.value??0);
 if(Math.abs(triggers)>.25)window.scrollBy(0,triggers*24);
 previous=buttons;
},40);
