export type SkipSegmentKind = 'intro'|'recap'|'credits';
export type SkipSegment = {kind:SkipSegmentKind;start:number;end:number};

export function normalizeSkipSegments(value:unknown,duration:number):SkipSegment[] {
 if (!Array.isArray(value) || value.length > 24 || !Number.isFinite(duration) || duration <= 0) return [];

 const segments:SkipSegment[] = [];
 for (const entry of value) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  const {kind,start,end} = entry as Record<string,unknown>;
  if (kind !== 'intro' && kind !== 'recap' && kind !== 'credits') return [];
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) ||
      start < 0 || end <= start || end > duration) return [];
  segments.push({kind,start,end});
 }
 segments.sort((first,second) => first.start - second.start);
 return segments.some((segment,index) => index > 0 && segments[index-1].end > segment.start) ? [] : segments;
}
