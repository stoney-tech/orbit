import type {StreamTitle} from './stream-catalog';

type Inputs = {
 watchedKeys:readonly string[];
 savedKeys:readonly string[];
 completedKeys:readonly string[];
 preferredGenres:readonly number[];
 hideCompleted:boolean;
};
const keyOf = (item:StreamTitle) => item.type + ':' + item.id;
const terms = (description?:string) => new Set((description?.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu) ?? []).slice(0,120));

export function rankForYou(catalogue:readonly StreamTitle[],input:Inputs,limit=10) {
 const items = new Map(catalogue.map(item => [keyOf(item),item]));
 const viewed = new Set(input.watchedKeys);
 const saved = new Set(input.savedKeys);
 const completed = new Set(input.completedKeys);
 const affinities = new Map<number,number>();
 const preferred = new Set(input.preferredGenres);
 const types = new Map<StreamTitle['type'],number>();
 const words = new Set<string>();
 function learn(item:StreamTitle,weight:number) {
  for (const genre of new Set(item.genres)) affinities.set(genre,(affinities.get(genre) ?? 0)+weight);
  types.set(item.type,(types.get(item.type) ?? 0)+weight);
 }
 input.watchedKeys.slice(0,16).forEach((key,index) => {
  const item = items.get(key);
  if (!item) return;
  learn(item,(1 + Number(completed.has(key))*.3) / (1+index*.18));
  if (index < 5) for (const word of terms(item.description)) words.add(word);
 });
 for (const key of [...saved].slice(0,20)) {
  const item = items.get(key);
  if (item && !viewed.has(key)) learn(item,.65);
 }
 const personalized = affinities.size > 0 || preferred.size > 0;
 const ranks = [...items.values()].flatMap(item => {
  const key = keyOf(item);
  if (viewed.has(key) && (!completed.has(key) || input.hideCompleted)) return [];
  if (completed.has(key) && input.hideCompleted) return [];
  const genres = [...new Set(item.genres)];
  const interest = genres.reduce((score,genre) => score + (affinities.get(genre) ?? 0)*2 + (preferred.has(genre) ? 4 : 0),0);
  const description = [...terms(item.description)].filter(term => words.has(term)).length;
  const score = interest + Math.min(description,8)*.25 + Math.min(types.get(item.type) ?? 0,5)*.22 +
   Math.log1p(Math.max(0,item.popularity ?? 0))*.25 + (item.rating ?? 0)*.15 + (saved.has(key) ? .7 : 0) -
   (completed.has(key) ? 2 : 0);
  return [{item,score}];
 });
 ranks.sort((a,b) => b.score-a.score || keyOf(a.item).localeCompare(keyOf(b.item)));
 return {items:ranks.slice(0,limit).map(rank => rank.item),personalized};
}
