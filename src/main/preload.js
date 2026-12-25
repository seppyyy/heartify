'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Keep constants inlined here because sandboxed Electron preload scripts
// cannot require arbitrary local relative files.
const CHANNELS = Object.freeze({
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
  REFRESH_PLAYBACK: 'widget:refresh-playback',
  PLAYBACK_UPDATED: 'event:playback-updated',
  CONFIG_UPDATED: 'event:config-updated',
  AUTH_UPDATED: 'event:auth-updated',
});

const HEART_GEOMETRY = Object.freeze({
  viewBox: { width: 280, height: 260, centerX: 140, centerY: 126 },
  pathD:
    'M 140 218 C 132 212 42 154 36 96 C 32 58 62 30 96 30 C 117 30 132 42 140 58 C 148 42 163 30 184 30 C 218 30 248 58 244 96 C 238 154 148 212 140 218 Z',
});

function subscribe(channel, callback) {
  if (typeof callback !== 'function') {
    return () => {};
  }
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('widgetAPI', {
  heartGeometry: HEART_GEOMETRY,
  getInitialState: () => ipcRenderer.invoke(CHANNELS.GET_INITIAL_STATE),
  setIgnoreMouse: (ignore, forward = true) =>
    ipcRenderer.send(CHANNELS.SET_IGNORE_MOUSE, { ignore: Boolean(ignore), forward: Boolean(forward) }),
  dragStart: () => ipcRenderer.send(CHANNELS.DRAG_START),
  dragMove: () => ipcRenderer.send(CHANNELS.DRAG_MOVE),
  dragEnd: () => ipcRenderer.send(CHANNELS.DRAG_END),
  sendPlaybackCommand: (command) => ipcRenderer.invoke(CHANNELS.PLAYBACK_COMMAND, command),
  adjustVolume: (delta) => ipcRenderer.invoke(CHANNELS.ADJUST_VOLUME, Number(delta)),
  refreshPlayback: () => ipcRenderer.invoke(CHANNELS.REFRESH_PLAYBACK),
  openSpotify: () => ipcRenderer.invoke(CHANNELS.OPEN_SPOTIFY),
  openSettings: () => ipcRenderer.invoke(CHANNELS.OPEN_SETTINGS),
  showContextMenu: () => ipcRenderer.send(CHANNELS.SHOW_CONTEXT_MENU),
  toggleClickThrough: () => ipcRenderer.invoke(CHANNELS.TOGGLE_CLICK_THROUGH),
  updateConfig: (partial) => ipcRenderer.invoke(CHANNELS.UPDATE_CONFIG, partial),
  minimizeWindow: () => ipcRenderer.send(CHANNELS.MINIMIZE_WINDOW),
  closeWindow: () => ipcRenderer.send(CHANNELS.CLOSE_WINDOW),
  onPlaybackUpdated: (cb) => subscribe(CHANNELS.PLAYBACK_UPDATED, cb),
  onConfigUpdated: (cb) => subscribe(CHANNELS.CONFIG_UPDATED, cb),
  onAuthUpdated: (cb) => subscribe(CHANNELS.AUTH_UPDATED, cb),
});
