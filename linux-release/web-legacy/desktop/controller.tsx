import {useEffect} from 'react';
import {readControllerMap,controllerMapKey} from './controller-map';
const visible=(e:HTMLElement)=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2&&getComputedStyle(e).visibility==='visible'&&!e.matches(':disabled')&&!e.closest('[hidden],[inert]');};
function setText(input:HTMLInputElement,value:string){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}
const recentSearchKey='orbit-controller-recent-searches';
function recentSearches():string[]{try{
 const entries:unknown=JSON.parse(localStorage.getItem(recentSearchKey)||'[]');
 return Array.isArray(entries)?entries.filter((entry):entry is string=>typeof entry==='string').slice(0,8):[];
}catch{return [];}}
function keyboard(input:HTMLInputElement){
 if(document.querySelector('.controller-keyboard'))return;
 const dialog=document.createElement('dialog');
 dialog.className='controller-keyboard';
 const heading=document.createElement('h2');
 const search=input.type==='search'||/search/i.test(input.getAttribute('aria-label')??input.placeholder);
 heading.textContent=search?'Search':input.getAttribute('aria-label')||'Enter text';
 const text=document.createElement('input');
 text.type=input.type==='password'?'password':'text';
 text.value=input.value;
 text.setAttribute('aria-label',heading.textContent);
 const keys=document.createElement('div');
 keys.className='controller-keys';
 const actions=document.createElement('div');
 const suggestions=document.createElement('div');
 suggestions.setAttribute('aria-label','Recent searches and suggestions');
 let shift=false,symbols=false;
 function key(label:string,action:()=>void){
  const button=document.createElement('button');button.textContent=label;button.onclick=action;return button;
 }
 function renderSuggestions(){
  const value=text.value.trim().toLowerCase();
  const hints=(search?recentSearches():[]).filter(entry=>!value||entry.toLowerCase().includes(value));
  suggestions.replaceChildren(...hints.map(hint=>key(hint,()=>{text.value=hint;renderSuggestions();})));
 }
 function renderKeys(){
  const letters=symbols?'0123456789!@#$%^&*()-_+=[]{}.,:/?':shift?'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789':'abcdefghijklmnopqrstuvwxyz0123456789';
  keys.replaceChildren(...[...letters,' '].map(char=>key(char===' '?'Space':char,()=>{text.value+=char;renderSuggestions();})));
 }
 function submit(){
  const value=search?text.value.trim():text.value;
  if(search&&value){try{localStorage.setItem(recentSearchKey,JSON.stringify([value,...recentSearches().filter(item=>item!==value)].slice(0,8)));}catch{}}
  setText(input,value);
  if(search)input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  dialog.close();
 }
 [
  key('Shift',()=>{shift=!shift;renderKeys();}),key('Symbols',()=>{symbols=!symbols;renderKeys();}),
  key('Backspace',()=>{text.value=text.value.slice(0,-1);renderSuggestions();}),
  key('Clear',()=>{text.value='';renderSuggestions();}),key(search?'Search':'Done',submit),key('Cancel',()=>dialog.close())
 ].forEach(button=>actions.appendChild(button));
 text.addEventListener('input',renderSuggestions);
 text.addEventListener('keydown',event=>{if(event.key==='Enter')submit();});
 renderKeys();renderSuggestions();
 [heading,text,suggestions,keys,actions].forEach(element=>dialog.appendChild(element));
 dialog.addEventListener('close',()=>{dialog.remove();if(input.isConnected)input.focus();},{once:true});
 document.body.appendChild(dialog);dialog.showModal();keys.querySelector('button')?.focus();
}
const focusSelector='button,input,select,textarea,a[href],[role="button"],[tabindex="0"]';
const modal=()=>document.querySelector<HTMLDialogElement>('dialog[open]')??document.querySelector<HTMLElement>('dialog[open],[aria-modal=true]');
function focusables(root:Document|HTMLElement=document){
 return [...root.querySelectorAll<HTMLElement>(focusSelector)].filter(visible);
}

function choose(input:HTMLSelectElement){
 const dialog=document.createElement('dialog');
 dialog.className='controller-keyboard controller-options';
 dialog.setAttribute('aria-label',input.getAttribute('aria-label')??'Options');
 for(const option of input.options){
  if(option.disabled||option.hidden||option.closest('optgroup[disabled]'))continue;
  const button=document.createElement('button');
  button.textContent=option.label;
  button.setAttribute('aria-pressed',String(option.selected));
  button.onclick=()=>{
   Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(input,option.value);
   input.dispatchEvent(new Event('input',{bubbles:true}));
   input.dispatchEvent(new Event('change',{bubbles:true}));
   dialog.close();
  };
  dialog.appendChild(button);
 }
 dialog.addEventListener('close',()=>{dialog.remove();if(input.isConnected)input.focus();},{once:true});
 document.body.appendChild(dialog);
 dialog.showModal();
 (dialog.querySelector<HTMLElement>('[aria-pressed=true]')??dialog.querySelector('button'))?.focus();
}

function move(dx:number,dy:number){
 const root=modal()??document;
 const nodes=focusables(root);
 const current=document.activeElement as HTMLElement;
 if(!nodes.includes(current)){
  (nodes.find(node=>node.matches('.catalog-play-actions button,[aria-current=page]'))??nodes[0])?.focus();
  return;
 }
 if(dx&&current instanceof HTMLInputElement&&current.type==='range'){
  setText(current,String(Math.min(Number(current.max||100),Math.max(Number(current.min||0),Number(current.value)+dx*Number(current.step||1)))));
  return;
 }
 const rect=current.getBoundingClientRect(),centerX=rect.x+rect.width/2,centerY=rect.y+rect.height/2;
 const target=nodes.filter(node=>node!==current).map(node=>{
  const box=node.getBoundingClientRect(),x=box.x+box.width/2-centerX,y=box.y+box.height/2-centerY;
  return {node,along:x*dx+y*dy,across:Math.abs(x*dy-y*dx)};
 }).filter(candidate=>candidate.along>3).sort((a,b)=>(a.along+a.across*3)-(b.along+b.across*3))[0];
 if(target){target.node.focus({preventScroll:true});target.node.scrollIntoView({block:'nearest',inline:'nearest'});}
}

function scrollFocus(x:number,y:number){
 const focused=document.activeElement;
 const strip=focused?.closest('.center-strip');
 const panel=modal()??focused?.closest('.catalog-seasons-panel,.launch-panel,.media-library');
 if(x&&strip)strip.scrollBy(x,0);
 if(y&&panel&&panel.scrollHeight>panel.clientHeight)panel.scrollBy(0,y);
 else if(y)window.scrollBy(0,y);
}

export default function Controller(){
 useEffect(()=>{
  let previous:boolean[]=[],held='',last=0,padIndex=-1;
  let mapping=readControllerMap(),stored=localStorage.getItem(controllerMapKey);
  const timer=window.setInterval(()=>{
   const pads=[...navigator.getGamepads?.()??[]];
   const pad=pads.find(candidate=>candidate?.index===padIndex&&candidate.connected)??pads.find(candidate=>candidate?.connected);
   if(!pad){previous=[];held='';padIndex=-1;delete document.body.dataset.controller;return;}
   const buttons=pad.buttons.map(button=>button.pressed);
   if(padIndex!==pad.index){previous=[];padIndex=pad.index;}
   if(document.hidden||!document.hasFocus()){previous=buttons;held='';return;}
   const saved=localStorage.getItem(controllerMapKey);
   if(saved!==stored){stored=saved;mapping=readControllerMap();}
   const press=(index:number)=>buttons[index]&&!previous[index];
   const axis=(index:number)=>Math.abs(pad.axes[index]??0)>.55?pad.axes[index]:0;
   const dx=buttons[14]?-1:buttons[15]?1:Math.sign(axis(0)),dy=buttons[12]?-1:buttons[13]?1:Math.sign(axis(1));
   const direction=dy?'y'+dy:dx?'x'+dx:'';
   const now=performance.now();
   if(direction||buttons.some(Boolean))document.body.dataset.controller='true';
   if(direction&&(held!==direction||now-last>180)){move(dy?0:dx,dy);last=now;}
   held=direction;
   const player=document.querySelector('.center-video video');
   const videoAction=(detail:string)=>window.dispatchEvent(new CustomEvent('orbit-video-command',{detail}));
   if(press(mapping.select)){
    const activeModal=modal();
    if(document.activeElement===document.body||(activeModal&&!activeModal.contains(document.activeElement)))move(1,0);
    const focused=activeModal&&!activeModal.contains(document.activeElement)?null:document.activeElement;
    if(focused instanceof HTMLSelectElement)choose(focused);
    else if(focused instanceof HTMLInputElement&&['text','search','url','number','password','email'].includes(focused.type)&&!focused.closest('.controller-keyboard,.catalog-search-screen'))keyboard(focused);
    else if(focused instanceof HTMLElement)focused.click();
   }
   if(press(mapping.back)){
    const dialog=document.querySelector<HTMLDialogElement>('dialog[open]');
    if(dialog)dialog.close();
    else window.dispatchEvent(new Event('orbit-back'));
   }
   if(press(mapping.search)){
    const find=()=>focusables(modal()??document).find((element):element is HTMLInputElement=>element instanceof HTMLInputElement&&element.matches('input[type=search],input[placeholder*=Search],input[aria-label*=Search]'));
    const open=()=>{const input=find();if(input){if(input.closest('.catalog-search-screen'))input.closest('.catalog-search-screen')?.querySelector<HTMLElement>('.catalog-search-keyboard button')?.focus();else{input.focus();keyboard(input);}}};
    if(find())open();
    else if(!modal()){focusables().find(element=>element.matches('[aria-label="Search music"],[aria-label="Open catalog search"]'))?.click();requestAnimationFrame(open);}
   }
   if(press(mapping.home)||press(mapping.menu)){
    if(player){window.dispatchEvent(new Event('orbit-back'));requestAnimationFrame(()=>window.dispatchEvent(new Event('orbit-home')));}
    else window.dispatchEvent(new Event('orbit-home'));
   }
   if(press(mapping.visualizer)){
    if(player)videoAction('toggle');
    else document.querySelector<HTMLButtonElement>('.now-header button[aria-label^="Visualizer"]')?.click();
   }
   const preceding=press(mapping.previous),following=press(mapping.next);
   if(preceding||following){
    if(player)videoAction(preceding?'seek-back':'seek-forward');
    else if(!modal()){
     const sections=focusables().filter(button=>button.matches('[data-center-section]'));
     const section=sections.findIndex(button=>button.getAttribute('aria-current')==='page'||button===document.activeElement);
     if(sections.length){
      const target=sections[(Math.max(0,section)+(preceding?-1:1)+sections.length)%sections.length];
      target.focus();
      if(target.closest('.catalog-header'))target.click();
     }else document.querySelector<HTMLButtonElement>(preceding?'[aria-label="Previous song"]':'[aria-label="Next song"]')?.click();
    }
   }
   if(player){
    if(press(6))videoAction('volume-down');
    if(press(7))videoAction('volume-up');
   }else{
    const triggers=(pad.buttons[7]?.value??0)-(pad.buttons[6]?.value??0);
    scrollFocus(axis(2)*24,(Math.abs(triggers)>.2?triggers:axis(3))*26);
   }
   previous=buttons;
  },40);
  const keyboardMouse=()=>{delete document.body.dataset.controller;};
  document.addEventListener('pointerdown',keyboardMouse,{passive:true});
  return()=>{window.clearInterval(timer);document.removeEventListener('pointerdown',keyboardMouse);};
 },[]);
 return null;
}
