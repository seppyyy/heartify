'use strict';

const { createEmptyPlaybackState } = require('./base-provider');

class ProviderManager {
  constructor({ spotifyProvider, localProvider, getConfig }) {
    this.spotifyProvider = spotifyProvider;
    this.localProvider = localProvider;
    this.getConfig = getConfig;
    this.activeProvider = null;
    this.lastState = createEmptyPlaybackState();
  }

  _selectMode() {
    return this.getConfig().providerMode || 'auto';
  }

  async getPlaybackState() {
    const mode = this._selectMode();

    if (mode === 'spotify') {
      this.activeProvider = this.spotifyProvider;
      const state = await this.spotifyProvider.getPlaybackState();
      this.lastState = state;
      return state;
    }

    if (mode === 'local') {
      this.activeProvider = this.localProvider;
      const state = await this.localProvider.getPlaybackState();
      this.lastState = state;
      return state;
    }

    // Auto mode: prefer Spotify Web API when authenticated; fall back to local adapter otherwise.
    const spotifyAvailable = await this.spotifyProvider.isAvailable();
    if (spotifyAvailable) {
      const apiState = await this.spotifyProvider.getPlaybackState();
      if (!apiState.error || apiState.retryAfterMs > 0) {
        this.activeProvider = this.spotifyProvider;
        this.lastState = apiState;
        return apiState;
      }
      // If Spotify API errored (e.g., offline), attempt local fallback gracefully.
      const localAvailable = await this.localProvider.isAvailable();
      if (localAvailable) {
        const localState = await this.localProvider.getPlaybackState();
        if (localState.hasTrack || localState.connected) {
          this.activeProvider = this.localProvider;
          this.lastState = localState;
          return localState;
        }
      }
      this.activeProvider = this.spotifyProvider;
      this.lastState = apiState;
      return apiState;
    }

    const localAvailable = await this.localProvider.isAvailable();
    if (localAvailable) {
      this.activeProvider = this.localProvider;
      const localState = await this.localProvider.getPlaybackState();
      if (!localState.connected && !localState.hasTrack) {
        localState.statusMessage = 'Connect Spotify in Settings or play music locally';
      }
      this.lastState = localState;
      return localState;
    }

    this.activeProvider = null;
    const idleState = createEmptyPlaybackState({
      source: 'none',
      connected: false,
      statusMessage: 'Connect Spotify in Settings',
    });
    this.lastState = idleState;
    return idleState;
  }

  async sendCommand(command) {
    const provider = this.activeProvider;
    if (!provider) {
      return { ok: false, message: 'Connect Spotify or start a local media player first.' };
    }
    switch (command) {
      case 'play-pause':
        return provider.playPause(this.lastState);
      case 'next':
        return provider.next();
      case 'previous':
        return provider.previous();
      default:
        return { ok: false, message: `Unknown playback command: ${command}` };
    }
  }

  async adjustVolume(delta) {
    const provider = this.activeProvider;
    if (!provider) {
      return { ok: false, message: 'No active player for volume control.' };
    }
    return provider.adjustVolume(delta);
  }

  getLastState() {
    return { ...this.lastState };
  }

  async dispose() {
    await this.spotifyProvider?.dispose?.();
    await this.localProvider?.dispose?.();
  }
}

module.exports = {
  ProviderManager,
};
