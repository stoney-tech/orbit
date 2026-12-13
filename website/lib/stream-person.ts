import {imagePath,normalizeTitles,type StreamKind,type StreamTitle} from './stream-catalog';

export type StreamPerson = {
 id:number;
 name:string;
 biography?:string;
 photo:string|null;
 department?:string;
 credits:StreamTitle[];
};

export function streamPersonId(value:unknown):number | undefined {
 if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647) return value;
 if (typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value)) return streamPersonId(Number(value));
}

function object(value:unknown):Record<string,unknown> | undefined {
 return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : undefined;
}

function text(value:unknown,max:number) {
 return typeof value === 'string' ? value.trim().slice(0,max) || undefined : undefined;
}

function popularity(value:Record<string,unknown>) {
 return typeof value.popularity === 'number' && Number.isFinite(value.popularity) ? value.popularity : 0;
}

export function normalizeStreamPerson(value:unknown,expectedId:number):StreamPerson | undefined {
 const person = object(value);
 if (!person || person.id !== expectedId || person.adult === true) return;
 const name = text(person.name,240);
 if (!name) return;
 const rawCredits = object(person.combined_credits)?.cast;
 const cast = Array.isArray(rawCredits) ? rawCredits.slice(0,600).flatMap(entry => {
  const candidate = object(entry);
  return candidate && (candidate.media_type === 'movie' || candidate.media_type === 'tv') ? [candidate] : [];
 }) : [];
 const credits = (['movie','tv'] as StreamKind[]).flatMap(type => normalizeTitles(cast.filter(entry => entry.media_type === type)
   .sort((a,b) => popularity(b)-popularity(a)),type).slice(0,24));
 return {
  id:expectedId,name,photo:imagePath(person.profile_path),biography:text(person.biography,8000),
  department:text(person.known_for_department,80),credits,
 };
}
