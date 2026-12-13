export const streamSetupStorageKey = 'orbit-stream-setup-v1';
export const setupDraftStorageKey = 'orbit-setup-draft-v1';
export const setupSteps = ['Welcome','Appearance','Library','Catalogue','Sources','Storage','Preferences','Review'] as const;

export function streamSetupComplete(storage?:Pick<Storage,'getItem'>) {
 try {return (storage ?? localStorage).getItem(streamSetupStorageKey) === 'complete';}
 catch {return false;}
}

export function readSetupDraft(storage?:Pick<Storage,'getItem'>) {
 try {
  const step = (storage ?? localStorage).getItem(setupDraftStorageKey);
  if (step === null) return null;
  const index = setupSteps.findIndex(title => title === step);
  return index >= 0 ? index : null;
 } catch {return null;}
}

export function saveSetupDraft(step:number,storage?:Pick<Storage,'setItem'>) {
 if (setupSteps[step] === undefined) return;
 try {(storage ?? localStorage).setItem(setupDraftStorageKey,setupSteps[step]);}
 catch {}
}

export function clearSetupDraft(storage?:Pick<Storage,'removeItem'>) {
 try {(storage ?? localStorage).removeItem(setupDraftStorageKey);}
 catch {}
}

export function completeStreamSetup(storage?:Pick<Storage,'setItem'|'removeItem'>) {
 clearSetupDraft(storage);
 try {(storage ?? localStorage).setItem(streamSetupStorageKey,'complete');}
 catch {}
}

export function setupStepAfter(current:number, direction:-1|1) {
 return Math.min(setupSteps.length - 1,Math.max(0,current + direction));
}

export function setupConnectionStatus(response: {status:number;ok:boolean}) {
 if (response.ok) return 'Connection passed.';
 if (response.status === 401) return 'Sign in to test this connection.';
 if (response.status === 409) return 'A provider key has not been added.';
 if (response.status === 429) return 'The provider is busy. Try again later.';
 return 'Could not connect. Check the provider key and try again.';
}
