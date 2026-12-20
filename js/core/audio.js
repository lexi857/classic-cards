// Classic Cards — audio.js
// Central place that owns the background music track and every sound
// effect. Games never touch <audio> elements directly — they call
// Audio.sfx("shuffle") etc. so mute/volume logic stays in one place.
//
// NOTE: no audio files are bundled yet (see /assets/audio/README.md).
// This module is fully wired up and will work the moment real files
// are dropped in — nothing else in the app needs to change.

import { State } from "./state.js";

const MUSIC_SRC = "assets/audio/lounge-loop.mp3";

const SFX_SRC = {
  shuffle: "assets/audio/shuffle.mp3",
  deal: "assets/audio/deal.mp3",
  flip: "assets/audio/flip.mp3",
  chip: "assets/audio/chip.mp3",
  win: "assets/audio/win.mp3",
  lose: "assets/audio/lose.mp3",
};

let musicEl = null;
let sfxPool = {};
let unlocked = false;

function ensureMusicElement() {
  if (musicEl) return musicEl;
  musicEl = new window.Audio(MUSIC_SRC);
  musicEl.loop = true;
  musicEl.volume = 0.5;
  return musicEl;
}

function ensureSfxElement(name) {
  if (sfxPool[name]) return sfxPool[name];
  const src = SFX_SRC[name];
  if (!src) return null;
  const el = new window.Audio(src);
  el.volume = 0.8;
  sfxPool[name] = el;
  return el;
}

// Mobile browsers block audio until the first user gesture. Call this
// from the very first tap the app receives (router.js does this).
function unlock() {
  if (unlocked) return;
  unlocked = true;
  if (State.app.music) playMusic();
}

function playMusic() {
  if (!State.app.music) return;
  const el = ensureMusicElement();
  el.play().catch(() => {
    /* will retry after next user gesture via unlock() */
  });
}

function stopMusic() {
  if (musicEl) {
    musicEl.pause();
    musicEl.currentTime = 0;
  }
}

function setMusicEnabled(enabled) {
  State.setAppSetting("music", enabled);
  if (enabled) playMusic();
  else stopMusic();
}

function setSfxEnabled(enabled) {
  State.setAppSetting("soundEffects", enabled);
}

function sfx(name) {
  if (!State.app.soundEffects) return;
  const el = ensureSfxElement(name);
  if (!el) return;
  // Allow rapid overlapping plays (e.g. quick deal sequence).
  const instance = el.cloneNode();
  instance.volume = el.volume;
  instance.play().catch(() => {});
}

export const Audio = {
  unlock,
  playMusic,
  stopMusic,
  setMusicEnabled,
  setSfxEnabled,
  sfx,
};
