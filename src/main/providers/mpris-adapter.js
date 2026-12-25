'use strict';

const { execFile } = require('node:child_process');
const { BasePlaybackProvider, createEmptyPlaybackState } = require('./base-provider');

const FIELD_SEP = '\x1f';
const METADATA_FORMAT = [
  '{{status}}',
  '{{mpris:trackid}}',
  '{{xesam:title}}',
  '{{xesam:artist}}',
  '{{xesam:album}}',
  '{{mpris:artUrl}}',
  '{{position}}',
  '{{mpris:length}}',
  '{{xesam:url}}',
].join(FIELD_SEP);

function runExecFile(cmd, args, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

function parseMprisOutput(stdout) {
  const line = String(stdout || '').trim();
  if (!line) {
    return createEmptyPlaybackState({
      source: 'mpris',
      connected: true,
      hasTrack: false,
      statusMessage: 'Nothing playing locally',
    });
  }

  const parts = line.split(FIELD_SEP);
  if (parts.length < 9) {
    return createEmptyPlaybackState({
      source: 'mpris',
      connected: false,
      statusMessage: 'Could not parse MPRIS metadata',
      error: true,
    });
  }

  const [status, trackId, title, artist, album, artUrl, positionUs, lengthUs, url] = parts.map((p) =>
    p.trim()
  );

  const normalizedStatus = status.toLowerCase();
  const isPlaying = normalizedStatus === 'playing';
  const lowerId = trackId.toLowerCase();
  const lowerTitle = title.toLowerCase();
  const isAd =
    lowerId.includes('/ad/') ||
    lowerId.startsWith('spotify:ad:') ||
    (lowerTitle === 'advertisement' && !artist);
  const hasTrack = Boolean(title || trackId || isAd);

  const progressMs = Math.max(0, Math.round((Number(positionUs) || 0) / 1000));
  const durationMs = Math.max(0, Math.round((Number(lengthUs) || 0) / 1000));

  return createEmptyPlaybackState({
    source: 'mpris',
    connected: true,
    hasTrack,
    isAd,
    isPlaying,
    id: trackId || (isAd ? 'spotify:ad' : title ? `${title}::${artist}` : null),
    title: isAd ? 'AD' : title || '',
    artist: isAd ? '' : artist || '',
    album: isAd ? '' : album || '',
    albumArtUrl: isAd ? null : artUrl || null,
    progressMs,
    durationMs,
    trackUrl: isAd ? null : url || null,
    trackUri: trackId && trackId.startsWith('spotify:') ? trackId : null,
    updatedAt: Date.now(),
    statusMessage: hasTrack ? null : 'Nothing playing locally',
  });
}

class MprisProvider extends BasePlaybackProvider {
  constructor({ getConfig, execImpl = runExecFile, platform = process.platform }) {
    super('mpris');
    this.getConfig = getConfig;
    this.exec = execImpl;
    this.platform = platform;
    this.playerctlMissing = false;
  }

  _buildPlayerArgs(extraArgs) {
    const target = (this.getConfig().mprisPlayer || '').trim();
    if (target) {
      return ['-p', target, ...extraArgs];
    }
    return extraArgs;
  }

  async isAvailable() {
    if (this.platform !== 'linux' || this.playerctlMissing) {
      return false;
    }
    try {
      await this.exec('playerctl', ['--version'], 1000);
      return true;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        this.playerctlMissing = true;
      }
      return false;
    }
  }

  async getPlaybackState() {
    if (this.platform !== 'linux') {
      return createEmptyPlaybackState({
        source: 'mpris',
        connected: false,
        statusMessage: 'MPRIS is only available on Linux',
      });
    }
    if (this.playerctlMissing) {
      return createEmptyPlaybackState({
        source: 'mpris',
        connected: false,
        statusMessage: 'Install playerctl for local fallback',
      });
    }

    try {
      const stdout = await this.exec(
        'playerctl',
        this._buildPlayerArgs(['metadata', '--format', METADATA_FORMAT]),
        2000
      );
      return parseMprisOutput(stdout);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        this.playerctlMissing = true;
        return createEmptyPlaybackState({
          source: 'mpris',
          connected: false,
          statusMessage: 'Install playerctl for local fallback',
        });
      }
      const stderr = String(err?.stderr || '').toLowerCase();
      if (stderr.includes('no players found') || stderr.includes('no player could handle')) {
        return createEmptyPlaybackState({
          source: 'mpris',
          connected: false,
          statusMessage: 'Start Spotify or connect API',
        });
      }
      return createEmptyPlaybackState({
        source: 'mpris',
        connected: false,
        statusMessage: 'No active local media player',
      });
    }
  }

  async _sendCommand(command) {
    if (this.platform !== 'linux' || this.playerctlMissing) {
      return { ok: false, message: 'Local MPRIS playerctl is unavailable.' };
    }
    try {
      await this.exec('playerctl', this._buildPlayerArgs([command]), 2000);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err.message || `playerctl ${command} failed.` };
    }
  }

  async playPause() {
    return this._sendCommand('play-pause');
  }

  async next() {
    return this._sendCommand('next');
  }

  async previous() {
    return this._sendCommand('previous');
  }

  async adjustVolume(delta) {
    if (this.platform !== 'linux' || this.playerctlMissing) {
      return { ok: false, message: 'Local MPRIS playerctl is unavailable.' };
    }
    const step = Number(delta);
    if (!Number.isFinite(step) || step === 0) {
      return { ok: false, message: 'Invalid volume step.' };
    }
    try {
      const currentRaw = await this.exec('playerctl', this._buildPlayerArgs(['volume']), 1500);
      const current = Number(String(currentRaw).trim());
      if (!Number.isFinite(current)) {
        return { ok: false, message: 'Could not read player volume.' };
      }
      const next = Math.min(1, Math.max(0, current + step));
      await this.exec('playerctl', this._buildPlayerArgs(['volume', next.toFixed(2)]), 1500);
      return { ok: true, volume: Math.round(next * 100) };
    } catch (err) {
      return { ok: false, message: err.message || 'Could not adjust volume.' };
    }
  }
}

module.exports = {
  MprisProvider,
  parseMprisOutput,
  FIELD_SEP,
};
