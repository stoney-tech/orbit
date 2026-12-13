export function createOrbitMotionClock() {
 let elapsed = 0;
 let started: number | undefined;
 const time = (now: number) => elapsed + (started === undefined ? 0 : Math.max(0, now - started));

 return {
  seconds(now: number) {
   return time(now) / 1000;
  },
  setRunning(running: boolean, now: number) {
   if (running && started === undefined) started = now;
   if (!running && started !== undefined) {
    elapsed = time(now);
    started = undefined;
   }
  },
 };
}

const scene = createOrbitMotionClock();

export function orbitMotionTime() {
 return scene.seconds(performance.now());
}

// The application shell owns the clock. Each orb only draws while it is visible.
export function mountOrbitMotion() {
 const reduced = matchMedia('(prefers-reduced-motion: reduce)');
 const sync = () => scene.setRunning(!document.hidden && !reduced.matches &&
  document.documentElement.dataset.motion !== 'false', performance.now());
 document.addEventListener('visibilitychange', sync);
 window.addEventListener('orbit-liquid-preview', sync);
 reduced.addEventListener('change', sync);
 sync();

 return () => {
  document.removeEventListener('visibilitychange', sync);
  window.removeEventListener('orbit-liquid-preview', sync);
  reduced.removeEventListener('change', sync);
  scene.setRunning(false, performance.now());
 };
}
