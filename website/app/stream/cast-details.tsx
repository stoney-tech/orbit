'use client';

import {useEffect,useId,useRef,useState} from 'react';
import {ArrowLeft, Film, UserRound} from 'lucide-react';
import {imagePath,titleKey,type StreamTitle} from '../../lib/stream-catalog';
import {streamPersonId,type StreamPerson} from '../../lib/stream-person';

export type CastMember = {id:number;name:string;character?:string;photo?:string|null};

const photoUrl = (path:string) => 'https://image.tmdb.org/t/p/w500' + path;

function Portrait({path}:{path?:string|null}) {
 const photo = imagePath(path);
 return <span className="orbit-cast-art">
  <UserRound aria-hidden="true"/>
  {photo && <img loading="lazy" alt="" src={photoUrl(photo)} onError={event => {event.currentTarget.hidden = true;}}/>}
 </span>;
}

export default function CastDetails({cast,current,onOpenTitle}:{
 cast:CastMember[];current:StreamTitle;onOpenTitle?:(title:StreamTitle)=>void;
}) {
 const [selected,setSelected] = useState<CastMember>();
 const [result,setResult] = useState<{id:number;person?:StreamPerson;error?:string}>();
 const [retry,setRetry] = useState(0);
 const [expandedBio,setExpandedBio] = useState(false);
 const heading = useRef<HTMLHeadingElement>(null);
 const returnTo = useRef<HTMLButtonElement>(null);
 const headingId = useId();
 const panelId = useId();
 const members = [...new Map(cast.filter(member => member && streamPersonId(member.id) && member.name?.trim())
  .slice(0,24).map(member => [member.id,member])).values()];
 const id = selected?.id;
 const active = result?.id === id ? result : undefined;
 const person = active?.person;
 const credits = person?.credits.filter(title => titleKey(title) !== titleKey(current)) ?? [];

 useEffect(() => {
  if (!id) return;
  const controller = new AbortController();
  heading.current?.focus();
  fetch('/api/stream/person?id=' + id,{signal:controller.signal})
   .then(async response => {
    const payload = await response.json().catch(() => null) as {person?:StreamPerson;error?:string} | null;
    if (!response.ok || !payload?.person || payload.person.id !== id) throw Error(payload?.error || 'Could not load cast information.');
    if (!controller.signal.aborted) setResult({id,person:payload.person});
   }).catch(error => {
    if (!controller.signal.aborted) setResult({id,error:error instanceof Error ? error.message : 'Could not load cast information.'});
   });
  return () => controller.abort();
 },[id,retry]);

 function close() {
  setSelected(undefined);
  returnTo.current?.focus();
 }

 if (!members.length) return null;
 return <section className="orbit-cast">
  <h3>Cast</h3>
  <ul>{members.map(member => <li key={member.id}>
   <button type="button" className="orbit-cast-select" aria-expanded={id === member.id} aria-controls={id === member.id ? panelId : undefined}
    onClick={event => {
     if (id === member.id) {close();return;}
     returnTo.current = event.currentTarget;
     setResult(undefined);
     setRetry(0);
     setExpandedBio(false);
     setSelected(member);
    }}>
    <Portrait path={member.photo}/>
    <strong>{member.name}</strong>
    {member.character && <span>{member.character}</span>}
   </button>
  </li>)}</ul>
  {selected && <section className="orbit-person" id={panelId} aria-labelledby={headingId}
   onKeyDown={event => {
    if (event.key === 'Escape') {event.preventDefault();event.stopPropagation();close();}
   }}>
   <header className="orbit-person-heading">
    <h3 tabIndex={-1} ref={heading} id={headingId}>{person?.name ?? selected.name}</h3>
    <button type="button" onClick={close}><ArrowLeft size={15} aria-hidden="true"/>Back to cast</button>
   </header>
   {!active && <p role="status">Loading cast information…</p>}
   {active?.error && <p role="status">{active.error}{' '}
    <button type="button" onClick={() => {setResult(undefined);setRetry(value => value+1);}}>Try again</button>
   </p>}
   {person && <>
    <div className="orbit-person-intro">
     {(person.photo || selected.photo) && <Portrait path={person.photo || selected.photo}/>}
     <div>
      {person.department && <p>{person.department}</p>}
      {person.biography && <p className="orbit-person-biography">{person.biography.length > 600 && !expandedBio
       ? person.biography.slice(0,600).replace(/\s+\S*$/u,'') + '…' : person.biography}
      </p>}
      {(person.biography?.length ?? 0) > 600 && <button type="button" className="orbit-overview-toggle"
       aria-expanded={expandedBio} onClick={() => setExpandedBio(value => !value)}>
       {expandedBio ? 'Show less' : 'Read biography'}
      </button>}
     </div>
    </div>
    {(['movie','tv'] as const).map(kind => {
     const titles = credits.filter(title => title.type === kind);
     if (!titles.length) return null;
     const label = kind === 'movie' ? 'Movie credits' : 'Series credits';
     return <section className="orbit-person-credits" aria-label={label} key={kind}>
      <h4>{label}</h4>
      <ul>{titles.map(title => {
       const poster = imagePath(title.poster);
       const content = <><span className="orbit-person-credit-art">
        <Film aria-hidden="true"/>
        {poster && <img loading="lazy" src={photoUrl(poster)} alt="" onError={event => {event.currentTarget.hidden = true;}}/>}
       </span>
        <strong>{title.title}</strong>{title.year && <span>{title.year}</span>}</>;
       return <li key={titleKey(title)}>
        {onOpenTitle ? <button type="button" className="orbit-person-credit" onClick={event => {
         const dialog = event.currentTarget.closest('dialog');
         onOpenTitle(title);
         requestAnimationFrame(() => dialog?.querySelector<HTMLHeadingElement>('.orbit-title-summary h2')?.focus({preventScroll:true}));
        }}>{content}</button>
         : <div className="orbit-person-credit">{content}</div>}
       </li>;
      })}</ul>
     </section>;
    })}
   </>}
  </section>}
 </section>;
}
