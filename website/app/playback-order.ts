export class PlaybackOrder {
 ids:string[]=[];order:string[]=[];cursor=-1;shuffle=false;
 constructor(private random:()=>number=Math.random){}
 private mix(ids:string[]){const result=[...ids];for(let i=result.length-1;i>0;i--){const at=Math.floor(this.random()*(i+1));[result[i],result[at]]=[result[at],result[i]];}return result;}
 configure(ids:string[],current:string,shuffle:boolean){this.ids=[...new Set(ids)];this.shuffle=shuffle;this.order=shuffle?(this.ids.includes(current)?[current,...this.mix(this.ids.filter(id=>id!==current))]:this.mix(this.ids)):[...this.ids];this.cursor=this.order.indexOf(current);}
 select(id:string,ids?:string[]){if(ids)this.configure(ids,id,this.shuffle);else if(this.order.includes(id))this.cursor=this.order.indexOf(id);else this.configure(this.ids.includes(id)?this.ids:[...this.ids,id],id,this.shuffle);}
 matches(ids:string[]){return ids.length===this.ids.length&&ids.every((id,index)=>id===this.ids[index]);}
 enqueueNext(ids:string[],current:string){
  const additions=[...new Set(ids)].filter(id=>id!==current);
  const insert=(list:string[])=>{
   const remaining=list.filter(id=>!additions.includes(id));
   remaining.splice(remaining.indexOf(current)+1,0,...additions);
   return remaining;
  };
  this.ids=insert(this.ids);
  this.order=insert(this.order);
  this.cursor=this.order.indexOf(current);
  return this.ids;
 }
 setUpcoming(upcoming:string[],current:string){
  const played=this.cursor>=0?this.order.slice(0,this.cursor):[];
  const prefix=[...new Set([...played,current].filter(Boolean))];
  this.order=[...prefix,...new Set(upcoming.filter(id=>!prefix.includes(id)))];
  this.ids=[...this.order];
  this.cursor=this.order.indexOf(current);
  return this.ids;
 }
 move(direction:number,ended=false,repeat=false){if(!this.order.length)return;let index=this.cursor+direction;if(index<0){if(this.shuffle){this.cursor=0;return this.order[0];}index=this.order.length-1;}if(index>=this.order.length){if(ended&&!repeat)return;if(this.shuffle){const previous=this.order[this.cursor];this.order=this.mix(this.ids);if(this.order.length>1&&this.order[0]===previous)[this.order[0],this.order[1]]=[this.order[1],this.order[0]];}index=0;}this.cursor=index;return this.order[index];}
}
