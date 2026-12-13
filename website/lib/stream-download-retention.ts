export const gibibyte = 1024 ** 3;
export const cacheLimits = [0,1,4,8,16] as const;
export const retentionDays = [1,7,30] as const;

export type DownloadRetention = {limitGiB:number;days:number};
export type RetainedPart = {key:string;size:number;lastModified:number};

export function normalizeDownloadRetention(value?:Partial<DownloadRetention>|null):DownloadRetention {
 return {
  limitGiB:cacheLimits.find(limit => limit === value?.limitGiB) ?? 16,
  days:retentionDays.find(days => days === value?.days) ?? 7,
 };
}

export function planDownloadEviction(parts:readonly RetainedPart[],policy:DownloadRetention,now:number,clear=false) {
 const remove:RetainedPart[] = [];
 const remaining:RetainedPart[] = [];
 let bytes = 0;
 const cutoff = now - policy.days*86_400_000;
 for (const part of parts) {
  if (clear || policy.limitGiB === 0 || part.lastModified <= cutoff) remove.push(part);
  else {
   remaining.push(part);
   bytes += part.size;
  }
 }
 remaining.sort((left,right) => left.lastModified-right.lastModified || left.key.localeCompare(right.key));
 for (const part of remaining) {
  if (bytes <= policy.limitGiB*gibibyte) break;
  remove.push(part);
  bytes -= part.size;
 }
 return remove;
}
