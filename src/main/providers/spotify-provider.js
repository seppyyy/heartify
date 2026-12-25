'use strict';

const { SPOTIFY_API_BASE } = require('../../shared/constants');
const { BasePlaybackProvider, createEmptyPlaybackState } = require('./base-provider');

function pickBestArtwork(images) {
  if (!Array.isArray(images) || images.length === 0) {
    return null;
  }
  // Prefer medium-large square art (~300-640px) for crisp rendering inside the heart.
  const sorted = [...images].sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
  const medium = sorted.find((img) => {
    const w = Number(img.width) || 0;
    return w >= 280 && w <= 680;
  });
  return (medium || sorted[0]).url || null;
}

function normalizeSpotifyPlayback(payload) {
  if (!payload) {
    return createEmptyPlaybackState({
      source: 'spotify-api',
      connected: true,
      hasTrack: false,
      isAd: false,
      isPlaying: false,
      statusMessage: 'Nothing playing on Spotify',
    });
  }

  if (payload.currently_playing_type === 'ad' || payload.item?.type === 'ad') {
    return createEmptyPlaybackState({
      source: 'spotify-api',
      connected: true,
      hasTrack: true,
      isAd: true,
      isPlaying: Boolean(payload.is_playing),
      id: 'spotify:ad',
      title: 'AD',
      artist: '',
      album: '',
      albumArtUrl: null,
      progressMs: Math.max(0, Number(payload.progress_ms) || 0),
      durationMs: Math.max(0, Number(payload.item?.duration_ms) || 0),
      updatedAt: Date.now(),
      statusMessage: null,
    });
  }

  if (!payload.item) {
    return createEmptyPlaybackState({
      source: 'spotify-api',
      connected: true,
      hasTrack: false,
      isAd: false,
      isPlaying: false,
      statusMessage: 'Nothing playing on Spotify',
    });
  }

  const item = payload.item;
  const isEpisode = item.type === 'episode';
  const artist = isEpisode
    ? item.show?.name || 'Podcast'
    : Array.isArray(item.artists)
      ? item.artists.map((a) => a.name).filter(Boolean).join(', ')
      : '';
  const album = isEpisode ? item.show?.publisher || '' : item.album?.name || '';
  const albumArtUrl = isEpisode
    ? pickBestArtwork(item.images) || pickBestArtwork(item.show?.images)
    : pickBestArtwork(item.album?.images);

  return createEmptyPlaybackState({
    source: 'spotify-api',
    connected: true,
    hasTrack: true,
    isPlaying: Boolean(payload.is_playing),
    id: item.id || item.uri || null,
    title: item.name || 'Unknown Track',
    artist,
    album,
    albumArtUrl,
    progressMs: Math.max(0, Number(payload.progress_ms) || 0),
    durationMs: Math.max(0, Number(item.duration_ms) || 0),
    trackUrl: item.external_urls?.spotify || null,
    trackUri: item.uri || null,
    updatedAt: Date.now(),
    statusMessage: null,
  });
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) {
    return 0;
  }
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return 0;
}

class SpotifyApiProvider extends BasePlaybackProvider {
  constructor({ auth, fetchImpl = globalThis.fetch }) {
    super('spotify-api');
    this.auth = auth;
    this.fetch = fetchImpl;
    this.lastVolumePercent = null;
  }

  async isAvailable() {
    return this.auth.isAuthenticated();
  }

  async _request(endpoint, options = {}, retried = false) {
    const token = await this.auth.getValidAccessToken({ forceRefresh: retried });
    if (!token) {
      return { unauthorized: true, status: 401 };
    }

    const response = await this.fetch(`${SPOTIFY_API_BASE}${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });

    if (response.status === 401 && !retried) {
      return this._request(endpoint, options, true);
    }

    return { response, status: response.status };
  }

  async getPlaybackState() {
    if (!this.auth.isAuthenticated()) {
      return createEmptyPlaybackState({
        source: 'spotify-api',
        connected: false,
        statusMessage: 'Connect Spotify in Settings',
      });
    }

    try {
      const result = await this._request('/me/player/currently-playing?additional_types=track,episode');
      if (result.unauthorized || result.status === 401) {
        return createEmptyPlaybackState({
          source: 'spotify-api',
          connected: false,
          statusMessage: 'Spotify session expired. Reconnect in Settings.',
          error: true,
        });
      }

      const { response, status } = result;
      if (status === 204) {
        return createEmptyPlaybackState({
          source: 'spotify-api',
          connected: true,
          statusMessage: 'Nothing playing on Spotify',
        });
      }

      if (status === 429) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after')) || 10000;
        return createEmptyPlaybackState({
          source: 'spotify-api',
          connected: true,
          statusMessage: 'Rate limited by Spotify. Backing off…',
          retryAfterMs,
          error: true,
        });
      }

      if (!response.ok) {
        return createEmptyPlaybackState({
          source: 'spotify-api',
          connected: false,
          statusMessage: `Spotify API error (${status})`,
          error: true,
        });
      }

      const payload = await response.json();
      return normalizeSpotifyPlayback(payload);
    } catch (err) {
      return createEmptyPlaybackState({
        source: 'spotify-api',
        connected: false,
        statusMessage: err.message || 'Network error contacting Spotify',
        error: true,
      });
    }
  }

  async _sendPlayerCommand(endpoint, method = 'POST') {
    if (!this.auth.isAuthenticated()) {
      return { ok: false, message: 'Connect Spotify in Settings first.' };
    }
    try {
      const result = await this._request(endpoint, { method });
      if (result.unauthorized || result.status === 401) {
        return { ok: false, message: 'Spotify session expired. Please reconnect.' };
      }
      const { response, status } = result;
      if (status === 204 || status === 200 || status === 202) {
        return { ok: true };
      }
      if (status === 403) {
        return { ok: false, message: 'Playback controls require Spotify Premium.' };
      }
      if (status === 404) {
        return { ok: false, message: 'No active Spotify device found.' };
      }
      const payload = await response.json().catch(() => ({}));
      return {
        ok: false,
        message: payload.error?.message || `Spotify control error (${status})`,
      };
    } catch (err) {
      return { ok: false, message: err.message || 'Failed to contact Spotify.' };
    }
  }

  async playPause(currentState) {
    if (currentState && currentState.isPlaying) {
      return this._sendPlayerCommand('/me/player/pause', 'PUT');
    }
    return this._sendPlayerCommand('/me/player/play', 'PUT');
  }

  async next() {
    return this._sendPlayerCommand('/me/player/next', 'POST');
  }

  async previous() {
    return this._sendPlayerCommand('/me/player/previous', 'POST');
  }

  async adjustVolume(delta) {
    if (!this.auth.isAuthenticated()) {
      return { ok: false, message: 'Connect Spotify in Settings first.' };
    }
    const stepPercent = Math.round((Number(delta) || 0) * 100);
    if (!stepPercent) {
      return { ok: false, message: 'Invalid volume step.' };
    }
    try {
      let current = this.lastVolumePercent;
      if (!Number.isFinite(current)) {
        const info = await this._request('/me/player');
        if (info.response && info.response.ok) {
          const data = await info.response.json().catch(() => null);
          const vol = Number(data?.device?.volume_percent);
          if (Number.isFinite(vol)) {
            current = vol;
          }
        }
      }
      if (!Number.isFinite(current)) {
        current = 50;
      }
      const next = Math.min(100, Math.max(0, Math.round(current + stepPercent)));
      const res = await this._sendPlayerCommand(`/me/player/volume?volume_percent=${next}`, 'PUT');
      if (res.ok) {
        this.lastVolumePercent = next;
        return { ok: true, volume: next };
      }
      return res;
    } catch (err) {
      return { ok: false, message: err.message || 'Could not adjust Spotify volume.' };
    }
  }
}

module.exports = {
  SpotifyApiProvider,
  normalizeSpotifyPlayback,
  pickBestArtwork,
  parseRetryAfterMs,
};
