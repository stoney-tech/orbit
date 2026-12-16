const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const app=path.join(root,'linux-release/work/orbit-about-website/.sites-checkout/app');
const desktop=require('node:module').createRequire(path.join(app,'../package.json'));
const ts=desktop('typescript');

// Run the shared Canvas, idle, motion, particle and pulse contracts against Linux.
require('./music-visuals.cjs');
require('./strands-visual.cjs');

test('desktop bundles the shared painter and approved response values',()=>{
 for(const file of ['strands-core.ts','strands-visual.ts']){
  assert.ok(fs.lstatSync(path.join(app,file)).isFile());
  assert.deepEqual(fs.readFileSync(path.join(app,file)),fs.readFileSync(path.join(root,'shared-app-inputs/app',file)));
 }
 const core=load('strands-core.ts');
 const expected={Count:6,PulseScale:.035,PulseAttack:.04,PulseRelease:.2,PulseStrength:.8,
  PulseReference:.45,PulseFloor:.25,Amplitude:.19,Spread:.055,RestSpread:.07,
  BandFreedom:.28,BeatRatio:1.22,MaxParticles:1200,BurstParticles:130};
 for(const [key,value] of Object.entries(expected))assert.equal(core['strand'+key],value,key);
});

function load(file,dependencies={},storage,events){
 const {outputText}=ts.transpileModule(fs.readFileSync(path.join(app,file),'utf8'),{
  fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},
 });
 const exports={};
 new Function('exports','require','localStorage','window',outputText)(exports,
  id=>dependencies[id]??load(id+'.ts'),storage,events);
 return exports;
}

test('Linux settings migrate Nebula, select and retain Strands, and default to Classic',()=>{
 const values=new Map([['orbit-visualizer','nebula']]);
 const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
 const events=new EventTarget();
 const prefs=load('visualizer-preferences.ts',{},storage);
 const state=[];
 let cursor=0,mounted=false;
 const Settings=load('visualizer-settings.tsx',{
  './visualizer-preferences':prefs,'./visualizer':{default:()=>null},
  'react/jsx-runtime':desktop('react/jsx-runtime'),
  react:{
   useState(initial){
    const i=cursor++;
    return [state[i]??initial,value=>{state[i]=value;}];
   },
   useEffect(effect){if(!mounted)effect();},
  },
 },storage,events).default;
 function render(){
  cursor=0;
  const tree=Settings({reducedMotion:true});
  mounted=true;
  const controls={};
  function visit(node){
   if(Array.isArray(node))return node.forEach(visit);
   if(!node?.props)return;
   const props=node.props;
   if(props['aria-label'])controls[props['aria-label']]=props;
   if(props.preview)assert.equal(props.reducedMotion,true);
   visit(props.children);
  }
  visit(tree);
  return controls['Oscilloscope style'];
 }
 render(); // Mount and load persisted preferences.
 const style=render();
 assert.equal(values.get('orbit-visualizer'),'oscilloscope');
 assert.equal(style.value,'classic');
 assert.deepEqual(style.children.map(o=>o.props.children.join('')),['Classic','Strands (preview)']);
 style.onChange({target:{value:'strands'}});
 assert.equal(render().value,'strands');
 assert.equal(load('visualizer-preferences.ts',{},storage).readVisualizerOptions('oscilloscope').scopeStyle,'strands');
 prefs.writeVisualizerOptions('oscilloscope',{scopeStyle:'unknown'});
 assert.equal(prefs.readVisualizerOptions('oscilloscope').scopeStyle,'classic');
});
