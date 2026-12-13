const fs = require('node:fs');
const path = require('node:path');
const {modes:audioModes}=require('./audio-policy.cjs');
const subtitleDefaults = Object.freeze({
  subtitleSize: 42, subtitleColor: '#FFFFFF', subtitleBackground: 0,
  subtitleOutline: 1.65, subtitlePosition: 100, subtitleDelay: 0,
});
const defaults = {
  display: 'windowed', lastMode: 'windowed', decode: 'auto',
  interfaceMode: 'desktop',
  scaling: 'balanced', aspect: 'original', audio: 'auto', ...subtitleDefaults,
  audioOutput: 'automatic', preferAtmos: false, audioLanguage: '', preferAudioDescription: false,
  controlsTimeout: 3, tvFullscreen: false, autoNext: false, autoSkipIntros: false, episodeMarkers: true, sourceQualityMaximum: 0,
};
const modes = ['windowed', 'maximized', 'fullscreen'];
const validators = {
  interfaceMode: value => value === 'desktop' || value === 'tv',
  display: value => [...modes, 'remember'].includes(value),
  lastMode: value => modes.includes(value),
  decode: value => ['auto', 'software'].includes(value),
  scaling: value => ['balanced', 'sharp'].includes(value),
  aspect: value => ['original', 'fill'].includes(value),
  audio: value => typeof value === 'string' && value.length <= 220 && !/[\u0000-\u001f\u007f]/.test(value),
  audioOutput: value => audioModes.includes(value),
  preferAtmos: value => typeof value === 'boolean',
  audioLanguage: value => typeof value === 'string' && (value===''||/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(value)),
  preferAudioDescription: value => typeof value === 'boolean',
  subtitleSize: value => Number.isInteger(value) && value >= 20 && value <= 80,
  subtitleBackground: value => Number.isInteger(value) && value >= 0 && value <= 100,
  subtitleColor: value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),
  subtitleOutline: value => Number.isFinite(value) && value >= 0 && value <= 8,
  subtitlePosition: value => Number.isInteger(value) && value >= 20 && value <= 100,
  subtitleDelay: value => Number.isFinite(value) && value >= -10 && value <= 10,
  controlsTimeout: value => Number.isInteger(value) && value >= 0 && value <= 30,
  autoNext: value => typeof value === 'boolean',
  autoSkipIntros: value => typeof value === 'boolean',
  sourceQualityMaximum: value => [0,2160,1080,720,576].includes(value),
  episodeMarkers: value => typeof value === 'boolean',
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
module.exports.subtitleDefaults = subtitleDefaults;
