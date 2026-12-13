export const controllerDefaults={select:0,back:1,visualizer:2,menu:3,previous:4,next:5,home:16,search:9};
export const controllerMapKey='orbit-controller-map';
export type ControllerAction=keyof typeof controllerDefaults;

export function readControllerMap(){
 try{
  const mapping={...controllerDefaults,...JSON.parse(localStorage.getItem(controllerMapKey)??'{}')};
  const actions=Object.keys(controllerDefaults) as ControllerAction[];
  const values=actions.map(action=>mapping[action]);
  if(values.every(value=>Number.isInteger(value)&&value>=0&&value<=16&&!(value>=12&&value<=15))
   &&new Set(values).size===values.length)return Object.fromEntries(actions.map(action=>[action,mapping[action]])) as typeof controllerDefaults;
 }catch{}
 return controllerDefaults;
}
