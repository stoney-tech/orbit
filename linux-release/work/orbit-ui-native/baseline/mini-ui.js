const $ = id => document.getElementById(id);
const command = (action, value) => window.mini.command(action, value);
let state = {paused: true, expanded: false, volume: 1, queue: [], position: 0, duration: 0};
let dragging = false;
let queueSignature = '';
let currentArtwork = '';
const queueRows = new Map();

function clock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') : minutes) +
    ':' + String(total % 60).padStart(2, '0');
}

function range(element, value, max) {
  element.value = value;
  element.style.setProperty('--progress', Math.min(100, Math.max(0, max ? value / max * 100 : 0)) + '%');
}

function pressed(id, value) {
  $(id).setAttribute('aria-pressed', String(value));
}

function toggleQueue() {
  command('queue', !state.expanded);
}

for (const action of ['previous', 'play', 'next', 'restore', 'close', 'shuffle', 'repeat', 'favorite']) {
  $(action).addEventListener('click', () => command(action));
}
$('top').addEventListener('click', () => command('top', !state.top));
$('queue-toggle').addEventListener('click', toggleQueue);
$('queue-close').addEventListener('click', () => {
  command('queue', false);
  $('queue-toggle').focus();
});
$('volume').addEventListener('input', event => {
  range(event.target, Number(event.target.value), 1);
  command('volume', Number(event.target.value));
});
$('progress').addEventListener('pointerdown', () => { dragging = true; });
$('progress').addEventListener('pointercancel', () => { dragging = false; });
$('progress').addEventListener('input', event => {
  range(event.target, Number(event.target.value), state.duration);
  $('position').textContent = clock(event.target.value);
});
$('progress').addEventListener('change', event => {
  dragging = false;
  command('seek', Number(event.target.value));
});
$('progress').addEventListener('blur', () => { dragging = false; });
$('artwork').addEventListener('error', () => $('cover-wrap').classList.remove('has-art'));

function updateQueue() {
  const signature = JSON.stringify(state.queue);
  if (signature !== queueSignature) {
    queueSignature = signature;
    const ids = new Set(state.queue.map(row => row.id));
    for (const [id, element] of queueRows) {
      if (!ids.has(id)) { element.remove(); queueRows.delete(id); }
    }
    $('queue-list').querySelector('.queue-empty')?.remove();
    for (const track of state.queue) {
      let row = queueRows.get(track.id);
      if (!row) {
        row = document.createElement('button');
        row.type = 'button';
        row.className = 'queue-row';
        const art = document.createElement('img');
        art.className = 'queue-art';
        art.alt = '';
        art.addEventListener('error', () => art.style.visibility = 'hidden');
        const copy = document.createElement('span');
        copy.className = 'queue-copy';
        copy.append(document.createElement('strong'), document.createElement('small'));
        const playing = document.createElement('span');
        playing.className = 'glyph playing';
        playing.setAttribute('aria-hidden', 'true');
        const duration = document.createElement('span');
        duration.className = 'queue-time';
        row.append(art, copy, playing, duration);
        row.addEventListener('click', () => command('select', track.id));
        queueRows.set(track.id, row);
      }
      const [art, copy, , duration] = row.children;
      if (track.artwork) {
        if (art.getAttribute('src') !== track.artwork) { art.src = track.artwork; art.style.visibility = ''; }
      } else {
        art.removeAttribute('src');
        art.style.visibility = 'hidden';
      }
      copy.children[0].textContent = track.title;
      copy.children[1].textContent = track.artist;
      duration.textContent = track.duration > 0 ? clock(track.duration) : '';
      row.setAttribute('aria-label', track.title + (track.artist ? ' by ' + track.artist : ''));
      $('queue-list').append(row);
    }
    if (!state.queue.length) {
      const empty = document.createElement('p');
      empty.className = 'queue-empty';
      empty.textContent = 'Your queue is empty.';
      $('queue-list').append(empty);
    }
  }
  for (const [id, row] of queueRows) {
    if (id === state.id) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
    row.querySelector('.playing').classList.toggle('play', state.paused);
    if (id === state.id && state.duration > 0) row.querySelector('.queue-time').textContent = clock(state.duration);
  }
}

window.mini.onState(next => {
  state = {...state, ...next};
  $('title').textContent = state.title || 'Nothing playing';
  $('title').title = state.title || '';
  $('artist').textContent = state.artist || 'Orbit';
  $('album').textContent = [state.album, state.year].filter(Boolean).join(' · ');
  if (state.artwork !== currentArtwork) {
    currentArtwork = state.artwork || '';
    $('cover-wrap').classList.toggle('has-art', !!currentArtwork);
    if (currentArtwork) $('artwork').src = currentArtwork;
    else $('artwork').removeAttribute('src');
  }
  $('play').setAttribute('aria-label', state.paused ? 'Play' : 'Pause');
  $('play').firstElementChild.className = 'glyph ' + (state.paused ? 'play' : 'pause');
  for (const id of ['previous', 'next', 'favorite']) $(id).disabled = !state.id;
  pressed('favorite', state.favorite);
  $('favorite').firstElementChild.className = 'glyph ' + (state.favorite ? 'heart-filled' : 'heart');
  pressed('shuffle', state.shuffle);
  pressed('repeat', state.repeat > 0);
  pressed('top', state.top === true);
  $('repeat').setAttribute('aria-label', 'Repeat ' + ['off', 'all songs', 'one song'][state.repeat]);
  $('repeat').firstElementChild.className = 'glyph ' + (state.repeat === 2 ? 'repeat-one' : 'repeat');
  $('progress').max = state.duration || 1;
  $('progress').disabled = !state.duration;
  if (!dragging) {
    range($('progress'), Math.min(state.position, state.duration), state.duration);
    $('position').textContent = clock(state.position);
  }
  $('duration').textContent = clock(state.duration);
  $('progress').setAttribute('aria-valuetext', clock(state.position) + ' of ' + clock(state.duration));
  if (document.activeElement !== $('volume')) range($('volume'), state.volume, 1);
  $('player').classList.toggle('expanded', state.expanded);
  $('queue').hidden = !state.expanded;
  $('queue-toggle').setAttribute('aria-label', state.expanded ? 'Hide queue' : 'Show queue');
  $('queue-toggle').setAttribute('aria-expanded', String(state.expanded));
  updateQueue();
});

document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') {
    if (state.expanded) command('queue', false);
    else command('close');
    return;
  }
  if (event.target.matches('input,button') && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  if (event.key === ' ') { event.preventDefault(); command('play'); }
  else if (event.key === 'ArrowLeft') command('seek', Math.max(0, state.position - 10));
  else if (event.key === 'ArrowRight') command('seek', Math.min(state.duration, state.position + 10));
  else if (event.key === 'ArrowUp') command('volume', Math.min(1, state.volume + .05));
  else if (event.key === 'ArrowDown') command('volume', Math.max(0, state.volume - .05));
});
