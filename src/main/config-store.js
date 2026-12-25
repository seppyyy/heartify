'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_CONFIG,
  SIZE_LIMITS,
  OPACITY_LIMITS,
  POLL_LIMITS,
  PROVIDER_MODES,
  WINDOW_LAYERS,
  DEFAULT_REDIRECT_PORT,
  clamp,
} = require('../shared/constants');

function sanitizePosition(pos) {
  if (!pos || typeof pos !== 'object') {
    return null;
  }
  const x = Number(pos.x);
  const y = Number(pos.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

function sanitizeConfig(raw, base = DEFAULT_CONFIG, explicitPatch = raw) {
  const merged = { ...DEFAULT_CONFIG, ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  const patch = explicitPatch && typeof explicitPatch === 'object' ? explicitPatch : {};

  const size = clamp(Math.round(Number(merged.size) || DEFAULT_CONFIG.size), SIZE_LIMITS.min, SIZE_LIMITS.max);
  const opacity = Number(
    clamp(
      Number.isFinite(Number(merged.opacity)) ? Number(merged.opacity) : DEFAULT_CONFIG.opacity,
      OPACITY_LIMITS.min,
      OPACITY_LIMITS.max
    ).toFixed(2)
  );
  const pollIntervalMs = clamp(
    Math.round(Number(merged.pollIntervalMs) || DEFAULT_CONFIG.pollIntervalMs),
    POLL_LIMITS.min,
    POLL_LIMITS.max
  );
  const redirectPort = clamp(
    Math.trunc(Number(merged.redirectPort) || DEFAULT_REDIRECT_PORT),
    1024,
    65535
  );
  const providerMode = PROVIDER_MODES.includes(merged.providerMode)
    ? merged.providerMode
    : DEFAULT_CONFIG.providerMode;

  let windowLayer = WINDOW_LAYERS.includes(merged.windowLayer)
    ? merged.windowLayer
    : merged.alwaysOnTop === false
      ? 'normal'
      : 'top';
  // If caller explicitly toggled alwaysOnTop without passing windowLayer, sync it.
  if (patch.alwaysOnTop !== undefined && patch.windowLayer === undefined) {
    windowLayer = patch.alwaysOnTop ? 'top' : 'normal';
  }
  const alwaysOnTop = windowLayer === 'top';

  return {
    position: sanitizePosition(merged.position),
    size,
    opacity,
    alwaysOnTop,
    windowLayer,
    clickThrough: Boolean(merged.clickThrough),
    colorHalo: merged.colorHalo !== undefined ? Boolean(merged.colorHalo) : DEFAULT_CONFIG.colorHalo,
    heartbeatPulse:
      merged.heartbeatPulse !== undefined ? Boolean(merged.heartbeatPulse) : DEFAULT_CONFIG.heartbeatPulse,
    glowEnabled: Boolean(merged.glowEnabled),
    showProgressRing: Boolean(merged.showProgressRing),
    showIdleHint: Boolean(merged.showIdleHint),
    skipTaskbar: Boolean(merged.skipTaskbar),
    launchAtLogin: Boolean(merged.launchAtLogin),
    providerMode,
    pollIntervalMs,
    spotifyClientId: typeof merged.spotifyClientId === 'string' ? merged.spotifyClientId.trim() : '',
    redirectPort,
    mprisPlayer: typeof merged.mprisPlayer === 'string' ? merged.mprisPlayer.trim() : 'spotify',
    openHotkey:
      typeof merged.openHotkey === 'string' && merged.openHotkey.trim()
        ? merged.openHotkey.trim()
        : DEFAULT_CONFIG.openHotkey,
    toggleHotkey:
      typeof merged.toggleHotkey === 'string' && merged.toggleHotkey.trim()
        ? merged.toggleHotkey.trim()
        : DEFAULT_CONFIG.toggleHotkey,
  };
}

function atomicWriteJson(filePath, data, mode = 0o644) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, filePath);
}

class ConfigStore {
  constructor(filePath, envDefaults = {}) {
    this.filePath = filePath;
    this.envDefaults = envDefaults;
    this.data = this._load();
  }

  _buildEnvSeed() {
    const seed = { ...DEFAULT_CONFIG };
    if (this.envDefaults.SPOTIFY_CLIENT_ID) {
      seed.spotifyClientId = String(this.envDefaults.SPOTIFY_CLIENT_ID).trim();
    }
    if (this.envDefaults.SPOTIFY_REDIRECT_PORT) {
      seed.redirectPort = Number(this.envDefaults.SPOTIFY_REDIRECT_PORT) || DEFAULT_REDIRECT_PORT;
    }
    if (this.envDefaults.WIDGET_PROVIDER_MODE) {
      seed.providerMode = String(this.envDefaults.WIDGET_PROVIDER_MODE).trim().toLowerCase();
    }
    if (this.envDefaults.WIDGET_POLL_INTERVAL_MS) {
      seed.pollIntervalMs = Number(this.envDefaults.WIDGET_POLL_INTERVAL_MS) || POLL_LIMITS.default;
    }
    if (this.envDefaults.MPRIS_PLAYER !== undefined) {
      seed.mprisPlayer = String(this.envDefaults.MPRIS_PLAYER).trim();
    }
    return sanitizeConfig(seed);
  }

  _load() {
    const seed = this._buildEnvSeed();
    if (!fs.existsSync(this.filePath)) {
      return seed;
    }
    try {
      const content = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(content);
      const merged = sanitizeConfig(parsed, seed);
      // If user left spotifyClientId blank in JSON, allow .env to supply it.
      if (!merged.spotifyClientId && seed.spotifyClientId) {
        merged.spotifyClientId = seed.spotifyClientId;
      }
      return merged;
    } catch {
      return seed;
    }
  }

  getAll() {
    return { ...this.data, position: this.data.position ? { ...this.data.position } : null };
  }

  get(key) {
    return this.data[key];
  }

  update(partial) {
    const patch = partial && typeof partial === 'object' ? partial : {};
    this.data = sanitizeConfig({ ...this.data, ...patch }, this.data, patch);
    this.save();
    return this.getAll();
  }

  save() {
    atomicWriteJson(this.filePath, this.data, 0o600);
  }
}

module.exports = {
  ConfigStore,
  sanitizeConfig,
  sanitizePosition,
  atomicWriteJson,
};
