type CueTiming = {start:number;end:number;lastStart:number;lastEnd:number};
const originalTimings = new WeakMap<VTTCue,CueTiming>();

export const captionDelayLimit = 10;
export const captionDelayStep = .5;

export function normalizeCaptionDelay(value:unknown) {
 if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
 const increment = Math.round(value / captionDelayStep) * captionDelayStep;
 return Math.min(captionDelayLimit,Math.max(-captionDelayLimit,increment));
}

export function applyCaptionDelay(tracks:TextTrackList,value:number) {
 if (typeof VTTCue === 'undefined') return;
 const delay = normalizeCaptionDelay(value);
 for (const track of Array.from(tracks)) {
  if ((track.kind !== 'captions' && track.kind !== 'subtitles') || !track.cues) continue;
  // Timing changes can reorder the live cue list while it is being read.
  for (const cue of Array.from(track.cues)) {
   if (cue instanceof VTTCue) applyCueDelay(cue,delay);
  }
 }
}

function applyCueDelay(cue:VTTCue,delay:number) {
 const {startTime,endTime} = cue;
 const previous = originalTimings.get(cue);
 if (!delay && !previous) return;
 // A streaming engine may update cue times after a playlist discontinuity.
 const start = previous && previous.lastStart === startTime ? previous.start : startTime;
 const end = previous && previous.lastEnd === endTime ? previous.end : endTime;
 if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
 const nextStart = delay ? Math.max(0,start + delay) : start;
 const nextEnd = delay ? Math.max(nextStart,end + delay) : end;
 try {
  // Adjust the outer boundary first to keep the interval valid.
  if (nextStart > startTime) {
   if (endTime !== nextEnd) cue.endTime = nextEnd;
   cue.startTime = nextStart;
  } else {
   if (startTime !== nextStart) cue.startTime = nextStart;
   if (endTime !== nextEnd) cue.endTime = nextEnd;
  }
 } catch {
  // Some media engines expose managed cue timings that cannot be written.
 } finally {
  if (!delay && cue.startTime === start && cue.endTime === end) originalTimings.delete(cue);
  else originalTimings.set(cue,{start,end,lastStart:cue.startTime,lastEnd:cue.endTime});
 }
}
