function desktopSubtitleMessage(value) {
 if(!value)return '';
 const quota=value.allowance;
 const reset=quota?.reset?' Resets '+quota.reset+'.':'';
 if(value.status==='allowance'||value.status==='ready'&&quota?.remaining===0)return 'Download allowance reached.'+reset;
 if(value.status==='ready')return quota?.remaining>0?'Ready · '+quota.remaining+' downloads remaining':'Ready';
 return {
  'disabled':'OpenSubtitles is disabled.', 'configuration':'Add an application API key in Connections.',
  'sign_in':'Sign in to OpenSubtitles in Connections.', 'unavailable':'OpenSubtitles is unavailable.',
  'secure_storage':'Unlock the system keyring to save the connection.',
  'rate_limited':'OpenSubtitles is rate-limiting requests. Try again later.',
  'link_expired':'The temporary subtitle link expired. Choose the subtitle again to retry.',
  'media_identity':'Orbit needs a verified title and episode to find subtitles.',
  'invalid_file':'Choose a valid SRT, WebVTT, ASS or SSA subtitle in UTF-8 or UTF-16.',
  'searching':'Finding subtitles…', 'loading':'Loading subtitle…', 'empty':'No matching subtitles found.',
  'busy':'An OpenSubtitles request is already running.',
 }[value.status]??'';
}

function OpenSubtitlesSettings() {
 const h=F.jsx, hs=F.jsxs, {useEffect,useState}=v;
 const [settings,setSettings]=useState(null),[draft,setDraft]=useState({}),[pending,setPending]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{
  let current=true;
  B().entertainment('open-subtitles-status').then(config=>{
   if(current){setSettings(config);setDraft({...config.prefs,languages:config.prefs.languages.join(', ')});}
  }).catch(()=>{if(current)setMessage('Could not load subtitle preferences.');});
  return()=>{current=false;};
 },[]);
 const set=(name,value)=>setDraft(old=>({...old,[name]:value}));
 function toggle(name,label){return hs('label',{children:[h('input',{type:'checkbox',checked:draft[name]===true,onChange:e=>set(name,e.target.checked)}),label]});}
 function field(name,label,type='text'){
  return hs('label',{children:[label,h('input',{type,autoComplete:'off',value:draft[name]??'',onChange:e=>set(name,e.target.value)})]});
 }
 function select(name,label,options){
  return hs('label',{children:[label,h('select',{value:draft[name],onChange:e=>set(name,e.target.value),
   children:options.map(([value,text])=>h('option',{value,children:text},value))})]});
 }
 async function apply(test){
  setPending(true);setMessage(test?'Testing connection…':'');
  try{
   const {key='',username='',password='',...prefs}=draft;
   const result=await B().entertainment('open-subtitles-configure',{test,key,username,password,
    prefs:{...prefs,languages:prefs.languages.toLowerCase().split(/[\s,]+/).filter(Boolean)}});
   setMessage(test?desktopSubtitleMessage(result):'Preferences saved.');
   if(result.status==='ready'&&test)setDraft(old=>({...old,enabled:true,key:'',password:''}));
  }catch{setMessage('Could not update the subtitle connection.');}
  finally{setPending(false);}
 }
 return hs('section',{className:'launch-setting',children:[
  h('h2',{children:'OpenSubtitles'}),
  message&&h('p',{role:'status',children:message}),
  settings&&hs(F.Fragment,{children:[
   h('p',{children:desktopSubtitleMessage(settings)+(settings.signedIn?' · Account saved':'')}),
   toggle('enabled','Use OpenSubtitles'),
   field('key',settings.configured?'Application API key (saved)':'Application API key','password'),
   field('username','Account username (optional)'),field('password','Account password (optional)','password'),
   field('languages','Languages in order, e.g. en, es'),
   toggle('automatic','Automatically load strong online matches'),toggle('embedded','Prefer suitable embedded subtitles'),
   select('sdh','Hearing-impaired subtitles',[['include','Include'],['prefer','Prefer'],['exclude','Exclude']]),
   select('forced','Forced subtitles',[['include','Include'],['prefer','Prefer'],['exclude','Exclude'],['only','Only forced']]),
   hs('div',{children:[h('button',{disabled:pending,onClick:()=>apply(true),children:'Test and save'}),
    h('button',{disabled:pending,onClick:()=>apply(false),children:'Save preferences'})]})
  ]})
 ]});
}
