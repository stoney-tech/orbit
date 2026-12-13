import test from 'node:test';
import assert from 'node:assert/strict';
import {completeStreamSetup,readSetupDraft,saveSetupDraft,setupConnectionStatus,setupStepAfter,setupSteps,streamSetupComplete,streamSetupStorageKey} from '../app/stream/setup/state.ts';

test('setup advances through optional steps and keeps completion scoped to the browser', () => {
 const storage = new Map();
 const state = {getItem:key => storage.get(key) ?? null, setItem:(key,value) => storage.set(key,value),removeItem:key => storage.delete(key)};
 assert.equal(streamSetupComplete(state),false);
 assert.equal(setupStepAfter(0,-1),0);
 assert.equal(setupStepAfter(setupSteps.length-1,1),setupSteps.length-1);
 assert.deepEqual(setupSteps.filter((_,index) => setupStepAfter(index-1,1) === index),
  ['Welcome','Appearance','Library','Catalogue','Sources','Storage','Preferences','Review']);
 assert.equal(readSetupDraft(state),null);
 saveSetupDraft(-1,state);
 assert.equal(readSetupDraft(state),null);
 const storageStep = setupSteps.indexOf('Storage');
 saveSetupDraft(storageStep,state);
 assert.equal(readSetupDraft(state),storageStep);
 completeStreamSetup(state);
 assert.equal(readSetupDraft(state),null);
 assert.equal(storage.get(streamSetupStorageKey),'complete');
 assert.equal(streamSetupComplete(state),true);
 assert.equal(streamSetupComplete({getItem() {throw Error('Blocked storage');}}),false);
 assert.doesNotThrow(() => completeStreamSetup({setItem() {throw Error('Blocked storage');}, removeItem() {throw Error('Blocked storage');}}));
});

test('status wording follows the actual requested service result', () => {
 assert.match(setupConnectionStatus({status:200,ok:true}),/passed/);
 assert.match(setupConnectionStatus({status:401,ok:false}),/Sign in/);
 assert.match(setupConnectionStatus({status:409,ok:false}),/key has not/);
 assert.match(setupConnectionStatus({status:429,ok:false}),/busy/);
 assert.match(setupConnectionStatus({status:502,ok:false}),/Could not connect/);
});
