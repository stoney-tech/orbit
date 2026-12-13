(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.OrbitQueue=value;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
 const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
 class Queue {
  constructor(random=Math.random){this.ids=[];this.index=-1;this.shuffle=false;this.repeat='off';this.history=[];this.deck=[];this.round=false;this.random=random;}
  set(ids,current){if(!Array.isArray(ids)||!ids.length||ids.length>200||!ids.every(valid)||!valid(current))throw Error('Choose up to 200 indexed tracks');this.ids=[...ids];this.index=this.ids.indexOf(current);if(this.index<0){this.ids.unshift(current);this.ids=this.ids.slice(0,200);this.index=0;}this.history=[];this.deck=[];this.round=false;return this.current();}
  current(){return this.ids[this.index]||null;}
  next(ended=false){if(!this.ids.length)return null;if(ended&&this.repeat==='one')return this.current();let index;if(this.shuffle){if(!this.deck.length){if(this.round&&this.repeat!=='all')return null;this.round=true;this.deck=this.ids.map((_,i)=>i).filter(i=>i!==this.index);if(!this.deck.length)return this.repeat==='all'?this.current():null;for(let i=this.deck.length-1;i>0;i--){const j=Math.floor(this.random()*(i+1));[this.deck[i],this.deck[j]]=[this.deck[j],this.deck[i]];}}index=this.deck.pop();}else{index=this.index+1;if(index>=this.ids.length){if(this.repeat!=='all')return null;index=0;}}this.history.push(this.index);this.history=this.history.slice(-200);this.index=index;return this.current();}
  previous(){if(!this.ids.length)return null;this.index=this.history.length?this.history.pop():Math.max(0,this.index-1);this.deck=[];this.round=false;return this.current();}
  add(id,next=false){if(!valid(id)||this.ids.length>=200)throw Error('Queue is full or track is invalid');if(!this.ids.length){this.ids=[id];this.index=0;}else this.ids.splice(next?this.index+1:this.ids.length,0,id);this.deck=[];this.round=false;return this.current();}
  remove(index){if(!Number.isInteger(index)||index<0||index>=this.ids.length)throw Error('Invalid queue item');if(index===this.index)throw Error('Skip the playing track before removing it');this.ids.splice(index,1);if(index<this.index)this.index--;this.deck=[];this.round=false;this.history=[];}
  move(from,to){if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=this.ids.length||to>=this.ids.length)throw Error('Invalid queue move');const token=this.ids.map((id,index)=>({id,index})),current=token[this.index];const [item]=token.splice(from,1);token.splice(to,0,item);this.ids=token.map(v=>v.id);this.index=token.indexOf(current);this.history=[];this.deck=[];this.round=false;}
  options({shuffle=this.shuffle,repeat=this.repeat}){if(typeof shuffle!=='boolean'||!['off','all','one'].includes(repeat))throw Error('Invalid playback options');this.shuffle=shuffle;this.repeat=repeat;this.deck=[];this.round=false;}
  state(){return {ids:[...this.ids],index:this.index,shuffle:this.shuffle,repeat:this.repeat};}
 }
 return Queue;
});

