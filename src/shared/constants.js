'use strict';

/**
 * Canonical SVG heart path shared by the clipPath mask, contour progress ring,
 * outer border glow, and geometric pointer hit-testing.
 * Designed inside a 240x220 artboard (centered in a 280x260 viewBox so outer
 * glow and hover controls never clip against the transparent window edge).
 */
const HEART_VIEWBOX = Object.freeze({
  width: 280,
  height: 260,
  centerX: 140,
  centerY: 126,
});

// Classic, balanced symmetric heart centered at (140, 126), ~208px wide × ~190px tall.
const HEART_PATH_D = [
  'M 140 218',
  'C 132 212 42 154 36 96',
  'C 32 58 62 30 96 30',
  'C 117 30 132 42 140 58',
  'C 148 42 163 30 184 30',
  'C 218 30 248 58 244 96',
  'C 238 154 148 212 140 218',
  'Z',
].join(' ');

const DEFAULT_REDIRECT_PORT = 43821;
const SPOTIFY_AUTH_ENDPOINT = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

const SPOTIFY_SCOPES = Object.freeze([
  'user-read-currently-playing',
  'user-read-playback-state',
  'user-modify-playback-state',
]);

const SIZE_LIMITS = Object.freeze({
  min: 150,
  max: 440,
  default: 260,
});

const OPACITY_LIMITS = Object.freeze({
  min: 0.25,
  max: 1,
  default: 1,
});

const POLL_LIMITS = Object.freeze({
  min: 1500,
  max: 10000,
  default: 2500,
  pausedMs: 6000,
  idleMs: 10000,
  maxBackoffMs: 30000,
});

const PROVIDER_MODES = Object.freeze(['auto', 'spotify', 'local']);

const WINDOW_LAYERS = Object.freeze(['top', 'normal', 'desktop']);

const DEFAULT_CONFIG = Object.freeze({
  position: null, // { x: number, y: number } or null for first-launch centering
  size: SIZE_LIMITS.default,
  opacity: OPACITY_LIMITS.default,
  alwaysOnTop: true,
  windowLayer: 'top',
  clickThrough: false,
  colorHalo: true,
  heartbeatPulse: true,
  glowEnabled: false,
  showProgressRing: false,
  showIdleHint: true,
  skipTaskbar: true,
  launchAtLogin: false,
  providerMode: 'auto',
  pollIntervalMs: POLL_LIMITS.default,
  spotifyClientId: '',
  redirectPort: DEFAULT_REDIRECT_PORT,
  mprisPlayer: 'spotify',
  openHotkey: 'CommandOrControl+Shift+`',
  toggleHotkey: 'CommandOrControl+Shift+H',
});

// Window height preserves the viewBox aspect ratio plus modest bottom room for
// the compact hover control bar so it never clips outside the transparent window.
const WINDOW_EXTRA_HEIGHT_RATIO = 0.2;

function getWindowDimensions(size) {
  const safeWidth = clamp(Math.round(Number(size) || SIZE_LIMITS.default), SIZE_LIMITS.min, SIZE_LIMITS.max);
  const aspect = HEART_VIEWBOX.height / HEART_VIEWBOX.width;
  const safeHeight = Math.round(safeWidth * (aspect + WINDOW_EXTRA_HEIGHT_RATIO));
  return { width: safeWidth, height: safeHeight };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function buildRedirectUri(port) {
  const numericPort = Number(port) || DEFAULT_REDIRECT_PORT;
  const safePort = clamp(Math.trunc(numericPort), 1024, 65535);
  return `http://127.0.0.1:${safePort}/callback`;
}

const IPC_CHANNELS = Object.freeze({
  // Renderer -> Main
  GET_INITIAL_STATE: 'widget:get-initial-state',
  SET_IGNORE_MOUSE: 'widget:set-ignore-mouse',
  DRAG_START: 'widget:drag-start',
  DRAG_MOVE: 'widget:drag-move',
  DRAG_END: 'widget:drag-end',
  PLAYBACK_COMMAND: 'widget:playback-command',
  ADJUST_VOLUME: 'widget:adjust-volume',
  OPEN_SPOTIFY: 'widget:open-spotify',
  OPEN_SETTINGS: 'widget:open-settings',
  SHOW_CONTEXT_MENU: 'widget:show-context-menu',
  TOGGLE_CLICK_THROUGH: 'widget:toggle-click-through',
  MINIMIZE_WINDOW: 'widget:minimize-window',
  CLOSE_WINDOW: 'widget:close-window',
  UPDATE_CONFIG: 'widget:update-config',
  RESET_POSITION: 'widget:reset-position',
  START_SPOTIFY_AUTH: 'auth:start',
  CANCEL_SPOTIFY_AUTH: 'auth:cancel',
  DISCONNECT_SPOTIFY: 'auth:disconnect',
  GET_SETTINGS_STATE: 'settings:get-state',
  COPY_TEXT: 'settings:copy-text',
  REFRESH_PLAYBACK: 'widget:refresh-playback',

  // Main -> Renderer
  PLAYBACK_UPDATED: 'event:playback-updated',
  CONFIG_UPDATED: 'event:config-updated',
  AUTH_UPDATED: 'event:auth-updated',
});

module.exports = {
  HEART_VIEWBOX,
  HEART_PATH_D,
  DEFAULT_REDIRECT_PORT,
  SPOTIFY_AUTH_ENDPOINT,
  SPOTIFY_TOKEN_ENDPOINT,
  SPOTIFY_API_BASE,
  SPOTIFY_SCOPES,
  SIZE_LIMITS,
  OPACITY_LIMITS,
  POLL_LIMITS,
  PROVIDER_MODES,
  WINDOW_LAYERS,
  DEFAULT_CONFIG,
  WINDOW_EXTRA_HEIGHT_RATIO,
  IPC_CHANNELS,
  getWindowDimensions,
  clamp,
  buildRedirectUri,
};
