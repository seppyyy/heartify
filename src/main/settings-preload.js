'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Keep constants inlined for Electron sandbox: true compatibility.
const CHANNELS = Object.freeze({
  UPDATE_CONFIG: 'widget:update-config',
  RESET_POSITION: 'widget:reset-position',
  START_SPOTIFY_AUTH: 'auth:start',
  CANCEL_SPOTIFY_AUTH: 'auth:cancel',
  DISCONNECT_SPOTIFY: 'auth:disconnect',
  GET_SETTINGS_STATE: 'settings:get-state',
  COPY_TEXT: 'settings:copy-text',
  REFRESH_PLAYBACK: 'widget:refresh-playback',
  OPEN_SPOTIFY: 'widget:open-spotify',
  PLAYBACK_UPDATED: 'event:playback-updated',
  CONFIG_UPDATED: 'event:config-updated',
  AUTH_UPDATED: 'event:auth-updated',
});

function subscribe(channel, callback) {
  if (typeof callback !== 'function') {
    return () => {};
  }
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('settingsAPI', {
  getState: () => ipcRenderer.invoke(CHANNELS.GET_SETTINGS_STATE),
  updateConfig: (partial) => ipcRenderer.invoke(CHANNELS.UPDATE_CONFIG, partial),
  resetPosition: () => ipcRenderer.invoke(CHANNELS.RESET_POSITION),
  startSpotifyAuth: () => ipcRenderer.invoke(CHANNELS.START_SPOTIFY_AUTH),
  cancelSpotifyAuth: () => ipcRenderer.invoke(CHANNELS.CANCEL_SPOTIFY_AUTH),
  disconnectSpotify: () => ipcRenderer.invoke(CHANNELS.DISCONNECT_SPOTIFY),
  copyText: (text) => ipcRenderer.invoke(CHANNELS.COPY_TEXT, text),
  refreshPlayback: () => ipcRenderer.invoke(CHANNELS.REFRESH_PLAYBACK),
  openSpotify: () => ipcRenderer.invoke(CHANNELS.OPEN_SPOTIFY),
  onConfigUpdated: (cb) => subscribe(CHANNELS.CONFIG_UPDATED, cb),
  onAuthUpdated: (cb) => subscribe(CHANNELS.AUTH_UPDATED, cb),
  onPlaybackUpdated: (cb) => subscribe(CHANNELS.PLAYBACK_UPDATED, cb),
});
