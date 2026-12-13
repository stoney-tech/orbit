import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registerHooks} from 'node:module';

const hook = registerHooks({resolve(specifier,context,next) {
 if (specifier === './stream-history' && context.parentURL?.endsWith('/lib/watch-history.ts')) {
  return next(specifier + '.ts',context);
 }
 return next(specifier,context);
}});
const {watchHistory} = await import('../lib/watch-history.ts');
hook.deregister();

const episode = (number,position,duration,updatedAt,dismissed = 0) => ({
 id:'episode-'+number,catalogKey:'tmdb:tv:11:1:'+number,title:'Series · Episode '+number,
 position,duration,updatedAt,dismissed,url:'https://source.example.com/secret-link',
});

test('history keeps each watched episode and completed movie in activity order', () => {
 const unwatched = episode(3,0,40,400);
 const first = episode(1,40,40,100,1);
 const second = episode(2,20,40,300);
 const movie = {...first,catalogKey:'tmdb:movie:12',id:'movie',title:'Movie',updatedAt:200};
 const items = [first,second,unwatched,movie];
 const history = watchHistory(items);
 assert.deepEqual(history.map(entry => entry.id),['episode-2','movie','episode-1']);
 assert.deepEqual(history[0].episode,{series:'11',season:1,number:2});
 assert.equal(history[0].position,20);
 assert.equal(history[1].episode,undefined);
 assert.equal(history[2].completed,true);
 assert.ok(history.every(entry => !Object.hasOwn(entry,'url')));
 assert.deepEqual(items.map(item => item.id),['episode-1','episode-2','episode-3','movie']);
});

test('history filters completed playback and safely handles missing durations', () => {
 const first = episode(1,30,30,100);
 const second = episode(2,3,0,200);
 const bad = episode(3,Infinity,40,300);
 const items = [first,second,bad];
 assert.deepEqual(watchHistory(items,'completed').map(entry => entry.id),['episode-1']);
 const inProgress = watchHistory(items,'in-progress');
 assert.deepEqual(inProgress.map(entry => entry.id),['episode-2']);
 assert.equal(inProgress[0].duration,undefined);
});
