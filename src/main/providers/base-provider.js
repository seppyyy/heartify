'use strict';

function createEmptyPlaybackState(overrides = {}) {
  return {
    source: 'none',
    connected: false,
    isPlaying: false,
    hasTrack: false,
    isAd: false,
    id: null,
    title: '',
    artist: '',
    album: '',
    albumArtUrl: null,
    progressMs: 0,
    durationMs: 0,
    trackUrl: null,
    trackUri: null,
    updatedAt: Date.now(),
    statusMessage: null,
    retryAfterMs: 0,
    error: false,
    ...overrides,
  };
}

class BasePlaybackProvider {
  constructor(name) {
    this.name = name;
  }

  async isAvailable() {
    return false;
  }

  async getPlaybackState() {
    return createEmptyPlaybackState({ source: this.name });
  }

  async playPause(_currentState) {
    return { ok: false, message: 'Playback control not supported by this provider.' };
  }

  async next() {
    return { ok: false, message: 'Skip next not supported by this provider.' };
  }

  async previous() {
    return { ok: false, message: 'Skip previous not supported by this provider.' };
  }

  async adjustVolume(_delta) {
    return { ok: false, message: 'Volume control not supported by this provider.' };
  }

  async dispose() {}
}

module.exports = {
  createEmptyPlaybackState,
  BasePlaybackProvider,
};
