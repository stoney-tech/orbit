const fs = require('node:fs');
const path = require('node:path');
const defaults = {
  display: 'windowed', lastMode: 'windowed', decode: 'auto',
  scaling: 'balanced', aspect: 'original', audio: 'auto', subtitleSize: 42,
  subtitleColor: '#FFFFFF', subtitleBackground: 0, controlsTimeout: 3, tvFullscreen: false, autoNext: false,
};
const modes = ['windowed', 'maximized', 'fullscreen'];
const validators = {
  display: value => [...modes, 'remember'].includes(value),
  lastMode: value => modes.includes(value),
  decode: value => ['auto', 'software'].includes(value),
  scaling: value => ['balanced', 'sharp'].includes(value),
  aspect: value => ['original', 'fill'].includes(value),
  audio: value => typeof value === 'string' && value.length <= 220 && !/[\u0000-\u001f\u007f]/.test(value),
  subtitleSize: value => Number.isInteger(value) && value >= 20 && value <= 80,
  subtitleBackground: value => Number.isInteger(value) && value >= 0 && value <= 100,
  subtitleColor: value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),
  controlsTimeout: value => Number.isInteger(value) && value >= 0 && value <= 30,
  autoNext: value => typeof value === 'boolean',
  tvFullscreen: value => typeof value === 'boolean',
};

module.exports = function openSettings(directory) {
  const file = path.join(directory, 'embedded-player.json');
  let value = {...defaults};
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [key, valid] of Object.entries(validators)) if (valid(saved?.[key])) value[key] = saved[key];
  } catch {}
  return {
    get: () => ({...value}),
    set(changes, internal = false) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw Error('Invalid playback settings.');
      const next = {...value};
      for (const [key, candidate] of Object.entries(changes)) {
        if ((!internal && key === 'lastMode') || !Object.hasOwn(validators, key) || !validators[key](candidate)) {
          throw Error('Invalid playback setting.');
        }
        next[key] = candidate;
      }
      fs.writeFileSync(file+'.tmp', JSON.stringify(next), {mode:0o600});
      fs.renameSync(file+'.tmp', file);
      value = next;
      return {...value};
    },
  };
};
