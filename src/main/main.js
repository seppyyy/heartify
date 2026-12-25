'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  shell,
  screen,
  nativeImage,
  globalShortcut,
  clipboard,
  safeStorage,
} = require('electron');

const {
  IPC_CHANNELS,
  getWindowDimensions,
  clamp,
} = require('../shared/constants');
const { isSafeExternalUrl } = require('../shared/formatters');
const { loadEnvFile } = require('./env-loader');
const { ConfigStore } = require('./config-store');
const { TokenStore } = require('./token-store');
const { applyLaunchAtLogin } = require('./autostart');
const { SpotifyAuth } = require('./auth/spotify-auth');
const { SpotifyApiProvider } = require('./providers/spotify-provider');
const { MprisProvider } = require('./providers/mpris-adapter');
const { SmtcProvider } = require('./providers/smtc-adapter');
const { ProviderManager } = require('./providers/provider-manager');
const { PlaybackPoller } = require('./playback-poller');

// Improve transparency reliability on Linux X11/Wayland compositors.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

const isDev = process.argv.includes('--dev');
const projectRoot = path.resolve(__dirname, '..', '..');
const isWayland =
  process.platform === 'linux' &&
  (String(process.env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland' ||
    Boolean(process.env.WAYLAND_DISPLAY));
// Chromium/Electron on Wayland does not reliably forward mousemove events
// once setIgnoreMouseEvents(true, { forward: true }) is enabled, which would
// permanently lock out hover/right-click. Keep dynamic corner forwarding off on
// Wayland while still honoring explicit Click-Through Lock mode.
const supportsHoverForwarding = !isWayland;

let widgetWindow = null;
let settingsWindow = null;
let tray = null;
let configStore = null;
let tokenStore = null;
let spotifyAuth = null;
let providerManager = null;
let poller = null;
let dragSession = null;
let isQuitting = false;
let lastMouseIgnored = null;

function loadProjectEnv() {
  loadEnvFile(path.join(projectRoot, '.env'));
  // Also allow a .env file placed directly inside userData.
  try {
    loadEnvFile(path.join(app.getPath('userData'), '.env'));
  } catch {
    // Ignore if unavailable
  }
}

function getAssetPath(filename) {
  return path.join(projectRoot, 'assets', filename);
}

function loadNativeIcon(filename) {
  const iconPath = getAssetPath(filename);
  if (fs.existsSync(iconPath)) {
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) {
      return img;
    }
  }
  return nativeImage.createEmpty();
}

function getCenteredPosition(dims) {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  return {
    x: Math.round(area.x + (area.width - dims.width) / 2),
    y: Math.round(area.y + (area.height - dims.height) / 2),
  };
}

function ensureVisiblePosition(pos, dims) {
  if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') {
    return getCenteredPosition(dims);
  }
  const displays = screen.getAllDisplays();
  const margin = 48;
  const visibleOnAny = displays.some(({ workArea }) => {
    const overlapsX = pos.x + dims.width - margin > workArea.x && pos.x + margin < workArea.x + workArea.width;
    const overlapsY = pos.y + dims.height - margin > workArea.y && pos.y + margin < workArea.y + workArea.height;
    return overlapsX && overlapsY;
  });
  return visibleOnAny ? pos : getCenteredPosition(dims);
}

function applyWindowLayer(win, layer) {
  if (!win || win.isDestroyed()) {
    return;
  }
  const mode = layer === 'desktop' || layer === 'normal' ? layer : 'top';
  if (mode === 'top') {
    win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver');
  } else if (mode === 'desktop') {
    win.setAlwaysOnTop(false);
    win.blur();
  } else {
    win.setAlwaysOnTop(false);
  }
}

function applyIgnoreMouse(ignore, { forward = true } = {}) {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    return;
  }
  const explicitLock = Boolean(configStore.get('clickThrough'));
  const effectiveIgnore = explicitLock ? true : supportsHoverForwarding ? Boolean(ignore) : false;
  if (lastMouseIgnored === effectiveIgnore) {
    return;
  }
  lastMouseIgnored = effectiveIgnore;
  widgetWindow.setIgnoreMouseEvents(effectiveIgnore, { forward: forward && supportsHoverForwarding });
}

function broadcast(channel, payload) {
  for (const win of [widgetWindow, settingsWindow]) {
    if (win && !win.isDestroyed() && win.webContents) {
      win.webContents.send(channel, payload);
    }
  }
}

function buildSettingsPayload() {
  return {
    config: configStore.getAll(),
    auth: spotifyAuth.getStatus(),
    playback: providerManager.getLastState(),
    platform: process.platform,
    sessionType: process.env.XDG_SESSION_TYPE || '',
    configPath: configStore.filePath,
  };
}

function applyConfigSideEffects(nextConfig, prevConfig) {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    if (
      !prevConfig ||
      nextConfig.windowLayer !== prevConfig.windowLayer ||
      nextConfig.alwaysOnTop !== prevConfig.alwaysOnTop
    ) {
      applyWindowLayer(widgetWindow, nextConfig.windowLayer);
    }
    if (!prevConfig || nextConfig.skipTaskbar !== prevConfig.skipTaskbar) {
      widgetWindow.setSkipTaskbar(nextConfig.skipTaskbar);
    }
    if (!prevConfig || nextConfig.opacity !== prevConfig.opacity) {
      widgetWindow.setOpacity(clamp(nextConfig.opacity, 0.25, 1));
    }
    if (!prevConfig || nextConfig.size !== prevConfig.size) {
      const dims = getWindowDimensions(nextConfig.size);
      const [curX, curY] = widgetWindow.getPosition();
      const [curW, curH] = widgetWindow.getSize();
      const nextX = Math.round(curX + (curW - dims.width) / 2);
      const nextY = Math.round(curY + (curH - dims.height) / 2);
      const safePos = ensureVisiblePosition({ x: nextX, y: nextY }, dims);
      widgetWindow.setBounds({ x: safePos.x, y: safePos.y, width: dims.width, height: dims.height });
      configStore.update({ position: safePos });
    }
    if (!prevConfig || nextConfig.clickThrough !== prevConfig.clickThrough) {
      lastMouseIgnored = null;
      if (nextConfig.clickThrough) {
        applyIgnoreMouse(true, { forward: true });
      } else {
        applyIgnoreMouse(false, { forward: true });
      }
    }
  }

  if (prevConfig && nextConfig.launchAtLogin !== prevConfig.launchAtLogin) {
    applyLaunchAtLogin({ enabled: nextConfig.launchAtLogin, app, projectRoot });
  }

  if (
    prevConfig &&
    (nextConfig.providerMode !== prevConfig.providerMode ||
      nextConfig.mprisPlayer !== prevConfig.mprisPlayer ||
      nextConfig.pollIntervalMs !== prevConfig.pollIntervalMs)
  ) {
    poller?.triggerNow();
  }

  updateTrayMenu();
  broadcast(IPC_CHANNELS.CONFIG_UPDATED, configStore.getAll());
}

function updateConfig(partial) {
  const prev = configStore.getAll();
  const next = configStore.update(partial);
  applyConfigSideEffects(next, prev);
  return next;
}

function showAndFocusWidget() {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    createWidgetWindow();
    return;
  }
  if (widgetWindow.isMinimized()) {
    widgetWindow.restore();
  }
  widgetWindow.show();
  widgetWindow.focus();
  if (configStore.get('windowLayer') === 'top') {
    applyWindowLayer(widgetWindow, 'top');
  }
}

function resetWidgetPosition() {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    return;
  }
  const dims = getWindowDimensions(configStore.get('size'));
  const centered = getCenteredPosition(dims);
  widgetWindow.setBounds({ x: centered.x, y: centered.y, width: dims.width, height: dims.height });
  updateConfig({ position: centered });
}

async function openSpotifyApp() {
  const state = providerManager.getLastState();
  const candidates = [state.trackUri, state.trackUrl, 'spotify:', 'https://open.spotify.com'].filter(
    Boolean
  );
  for (const target of candidates) {
    if (!isSafeExternalUrl(target)) {
      continue;
    }
    try {
      await shell.openExternal(target);
      return { ok: true };
    } catch {
      // Try next fallback target
    }
  }
  return { ok: false, message: 'Could not open Spotify.' };
}

function buildActionMenuTemplate() {
  const config = configStore.getAll();
  const playback = providerManager.getLastState();
  const isPlaying = Boolean(playback.hasTrack && playback.isPlaying);

  return [
    {
      label: playback.hasTrack
        ? `${isPlaying ? '▶' : '❚❚'} ${playback.title}${playback.artist ? ` — ${playback.artist}` : ''}`
        : 'Heart Spotify Widget',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: isPlaying ? 'Pause' : 'Play',
      click: async () => {
        await providerManager.sendCommand('play-pause');
        poller?.triggerNow();
      },
    },
    {
      label: 'Next Track',
      click: async () => {
        await providerManager.sendCommand('next');
        poller?.triggerNow();
      },
    },
    {
      label: 'Previous Track',
      click: async () => {
        await providerManager.sendCommand('previous');
        poller?.triggerNow();
      },
    },
    {
      label: 'Open Spotify',
      click: () => {
        openSpotifyApp();
      },
    },
    { type: 'separator' },
    {
      label: 'Window Layer',
      submenu: [
        { label: 'Always on Top', type: 'radio', checked: config.windowLayer === 'top', click: () => updateConfig({ windowLayer: 'top' }) },
        { label: 'Normal', type: 'radio', checked: config.windowLayer === 'normal', click: () => updateConfig({ windowLayer: 'normal' }) },
        { label: 'Desktop Layer', type: 'radio', checked: config.windowLayer === 'desktop', click: () => updateConfig({ windowLayer: 'desktop' }) },
      ],
    },
    {
      label: `Click-Through Lock (${config.toggleHotkey.replace('CommandOrControl', 'Ctrl')})`,
      type: 'checkbox',
      checked: config.clickThrough,
      click: (item) => updateConfig({ clickThrough: item.checked }),
    },
    {
      label: 'Album Color Halo',
      type: 'checkbox',
      checked: config.colorHalo,
      click: (item) => updateConfig({ colorHalo: item.checked }),
    },
    {
      label: 'Heartbeat Pulse',
      type: 'checkbox',
      checked: config.heartbeatPulse,
      click: (item) => updateConfig({ heartbeatPulse: item.checked }),
    },
    {
      label: 'Start on Login',
      type: 'checkbox',
      checked: config.launchAtLogin,
      click: (item) => updateConfig({ launchAtLogin: item.checked }),
    },
    {
      label: 'Size',
      submenu: [
        { label: 'Compact (190px)', type: 'radio', checked: config.size === 190, click: () => updateConfig({ size: 190 }) },
        { label: 'Default (260px)', type: 'radio', checked: config.size === 260, click: () => updateConfig({ size: 260 }) },
        { label: 'Large (330px)', type: 'radio', checked: config.size === 330, click: () => updateConfig({ size: 330 }) },
        { label: 'Extra Large (400px)', type: 'radio', checked: config.size === 400, click: () => updateConfig({ size: 400 }) },
      ],
    },
    {
      label: 'Opacity',
      submenu: [1, 0.85, 0.7, 0.5, 0.35].map((value) => ({
        label: `${Math.round(value * 100)}%`,
        type: 'radio',
        checked: Math.abs(config.opacity - value) < 0.03,
        click: () => updateConfig({ opacity: value }),
      })),
    },
    {
      label: 'Source',
      submenu: [
        { label: 'Auto (Spotify API → Local)', type: 'radio', checked: config.providerMode === 'auto', click: () => updateConfig({ providerMode: 'auto' }) },
        { label: 'Spotify Web API Only', type: 'radio', checked: config.providerMode === 'spotify', click: () => updateConfig({ providerMode: 'spotify' }) },
        { label: 'Local Player (MPRIS / SMTC)', type: 'radio', checked: config.providerMode === 'local', click: () => updateConfig({ providerMode: 'local' }) },
      ],
    },
    { type: 'separator' },
    {
      label: 'Settings & Spotify Setup…',
      click: () => openSettingsWindow(),
    },
    {
      label: 'Reset Position',
      click: () => resetWidgetPosition(),
    },
    {
      label: widgetWindow && widgetWindow.isVisible() && !widgetWindow.isMinimized() ? 'Minimize' : 'Show Widget',
      click: () => {
        if (widgetWindow && widgetWindow.isVisible() && !widgetWindow.isMinimized()) {
          widgetWindow.minimize();
        } else {
          showAndFocusWidget();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];
}

function updateTrayMenu() {
  if (!tray) {
    return;
  }
  tray.setContextMenu(Menu.buildFromTemplate(buildActionMenuTemplate()));
}

function createTray() {
  const icon = loadNativeIcon('tray-heart.png');
  const trayIcon = process.platform === 'darwin' && !icon.isEmpty()
    ? icon.resize({ width: 18, height: 18 })
    : icon;
  tray = new Tray(trayIcon);
  tray.setToolTip('Heart Spotify Widget');
  tray.on('click', () => {
    showAndFocusWidget();
  });
  updateTrayMenu();
}

function createWidgetWindow() {
  const config = configStore.getAll();
  const dims = getWindowDimensions(config.size);
  const pos = ensureVisiblePosition(config.position, dims);

  widgetWindow = new BrowserWindow({
    width: dims.width,
    height: dims.height,
    x: pos.x,
    y: pos.y,
    transparent: true,
    frame: false,
    skipTaskbar: config.skipTaskbar,
    alwaysOnTop: config.alwaysOnTop,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    roundedCorners: false,
    backgroundColor: '#00000000',
    show: false,
    icon: loadNativeIcon('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: isDev,
    },
  });

  applyWindowLayer(widgetWindow, config.windowLayer);
  widgetWindow.setOpacity(clamp(config.opacity, 0.25, 1));
  if (config.clickThrough) {
    lastMouseIgnored = null;
    applyIgnoreMouse(true, { forward: true });
  }

  widgetWindow.loadFile(path.join(projectRoot, 'src', 'renderer', 'index.html'));

  widgetWindow.once('ready-to-show', () => {
    if (!widgetWindow || widgetWindow.isDestroyed()) {
      return;
    }
    widgetWindow.show();
    if (isDev) {
      widgetWindow.webContents.openDevTools({ mode: 'detach' });
    }
  });

  widgetWindow.on('minimize', () => updateTrayMenu());
  widgetWindow.on('restore', () => updateTrayMenu());
  widgetWindow.on('show', () => updateTrayMenu());

  widgetWindow.on('closed', () => {
    widgetWindow = null;
  });
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    settingsWindow.webContents.send(IPC_CHANNELS.AUTH_UPDATED, spotifyAuth.getStatus());
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 520,
    height: 670,
    minWidth: 460,
    minHeight: 560,
    title: 'Heart Spotify Widget — Settings',
    backgroundColor: '#130e19',
    autoHideMenuBar: true,
    icon: loadNativeIcon('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  settingsWindow.loadFile(path.join(projectRoot, 'src', 'renderer', 'settings.html'));
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function registerIpcHandlers() {
  ipcMain.handle(IPC_CHANNELS.GET_INITIAL_STATE, () => ({
    config: configStore.getAll(),
    playback: providerManager.getLastState(),
    auth: spotifyAuth.getStatus(),
    platform: process.platform,
    sessionType: process.env.XDG_SESSION_TYPE || '',
    supportsHoverForwarding,
  }));

  ipcMain.handle(IPC_CHANNELS.GET_SETTINGS_STATE, () => buildSettingsPayload());

  ipcMain.on(IPC_CHANNELS.SET_IGNORE_MOUSE, (_event, payload) => {
    const ignore = Boolean(payload && payload.ignore);
    const forward = payload && payload.forward === false ? false : true;
    applyIgnoreMouse(ignore, { forward });
  });

  ipcMain.on(IPC_CHANNELS.DRAG_START, () => {
    if (!widgetWindow || widgetWindow.isDestroyed() || configStore.get('clickThrough')) {
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const [winX, winY] = widgetWindow.getPosition();
    dragSession = { startCursorX: cursor.x, startCursorY: cursor.y, startWinX: winX, startWinY: winY };
  });

  ipcMain.on(IPC_CHANNELS.DRAG_MOVE, () => {
    if (!dragSession || !widgetWindow || widgetWindow.isDestroyed()) {
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const nextX = Math.round(dragSession.startWinX + (cursor.x - dragSession.startCursorX));
    const nextY = Math.round(dragSession.startWinY + (cursor.y - dragSession.startCursorY));
    widgetWindow.setPosition(nextX, nextY, false);
  });

  ipcMain.on(IPC_CHANNELS.DRAG_END, () => {
    if (!dragSession) {
      return;
    }
    dragSession = null;
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      const [x, y] = widgetWindow.getPosition();
      configStore.update({ position: { x, y } });
    }
  });

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_COMMAND, async (_event, command) => {
    const result = await providerManager.sendCommand(String(command || ''));
    poller?.triggerNow();
    return result;
  });

  ipcMain.handle(IPC_CHANNELS.ADJUST_VOLUME, async (_event, delta) => {
    return providerManager.adjustVolume(Number(delta));
  });

  ipcMain.handle(IPC_CHANNELS.REFRESH_PLAYBACK, () => {
    poller?.triggerNow();
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_SPOTIFY, () => openSpotifyApp());

  ipcMain.handle(IPC_CHANNELS.OPEN_SETTINGS, () => {
    openSettingsWindow();
    return { ok: true };
  });

  ipcMain.on(IPC_CHANNELS.SHOW_CONTEXT_MENU, () => {
    if (!widgetWindow || widgetWindow.isDestroyed()) {
      return;
    }
    const menu = Menu.buildFromTemplate(buildActionMenuTemplate());
    menu.popup({ window: widgetWindow });
  });

  ipcMain.handle(IPC_CHANNELS.TOGGLE_CLICK_THROUGH, () => {
    const next = !configStore.get('clickThrough');
    return updateConfig({ clickThrough: next });
  });

  ipcMain.on(IPC_CHANNELS.MINIMIZE_WINDOW, () => {
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.minimize();
    }
  });

  ipcMain.on(IPC_CHANNELS.CLOSE_WINDOW, () => {
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATE_CONFIG, (_event, partial) => {
    if (!partial || typeof partial !== 'object') {
      return configStore.getAll();
    }
    return updateConfig(partial);
  });

  ipcMain.handle(IPC_CHANNELS.RESET_POSITION, () => {
    resetWidgetPosition();
    return configStore.getAll();
  });

  ipcMain.handle(IPC_CHANNELS.START_SPOTIFY_AUTH, async () => {
    try {
      const status = await spotifyAuth.startLogin();
      poller?.triggerNow();
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err.message || 'Spotify login failed.', status: spotifyAuth.getStatus() };
    }
  });

  ipcMain.handle(IPC_CHANNELS.CANCEL_SPOTIFY_AUTH, () => {
    spotifyAuth.cancelLogin();
    return { ok: true, status: spotifyAuth.getStatus() };
  });

  ipcMain.handle(IPC_CHANNELS.DISCONNECT_SPOTIFY, () => {
    spotifyAuth.disconnect();
    poller?.triggerNow();
    return { ok: true, status: spotifyAuth.getStatus() };
  });

  ipcMain.handle(IPC_CHANNELS.COPY_TEXT, (_event, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });
}

function registerShortcuts() {
  const openHotkey = configStore.get('openHotkey') || 'CommandOrControl+Shift+`';
  for (const candidate of [openHotkey, 'CommandOrControl+~']) {
    try {
      if (globalShortcut.register(candidate, () => showAndFocusWidget())) {
        break;
      }
    } catch {
      // Try fallback accelerator syntax
    }
  }

  const hotkey = configStore.get('toggleHotkey') || 'CommandOrControl+Shift+H';
  try {
    globalShortcut.register(hotkey, () => {
      updateConfig({ clickThrough: !configStore.get('clickThrough') });
    });
  } catch {
    // Shortcut may already be claimed by the desktop environment.
  }
}

function initServices() {
  const userDataDir = app.getPath('userData');
  configStore = new ConfigStore(path.join(userDataDir, 'config.json'), process.env);
  tokenStore = new TokenStore(path.join(userDataDir, 'spotify-tokens.json'), safeStorage);

  spotifyAuth = new SpotifyAuth({
    tokenStore,
    getConfig: () => configStore.getAll(),
    openExternal: (url) => shell.openExternal(url),
    onAuthChange: (status) => {
      broadcast(IPC_CHANNELS.AUTH_UPDATED, status);
    },
  });

  const spotifyProvider = new SpotifyApiProvider({ auth: spotifyAuth });
  const localProvider =
    process.platform === 'win32'
      ? new SmtcProvider()
      : new MprisProvider({ getConfig: () => configStore.getAll() });

  providerManager = new ProviderManager({
    spotifyProvider,
    localProvider,
    getConfig: () => configStore.getAll(),
  });

  poller = new PlaybackPoller({
    fetchState: () => providerManager.getPlaybackState(),
    getIntervalMs: () => configStore.get('pollIntervalMs'),
    onUpdate: (state) => {
      broadcast(IPC_CHANNELS.PLAYBACK_UPDATED, state);
      updateTrayMenu();
    },
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    showAndFocusWidget();
    if (Array.isArray(argv) && argv.includes('--settings')) {
      openSettingsWindow();
    }
  });

  app.whenReady().then(() => {
    loadProjectEnv();
    initServices();
    registerIpcHandlers();
    registerShortcuts();
    createTray();

    const openSettingsOnLaunch = process.argv.includes('--settings');
    const delayMs = process.platform === 'linux' ? 150 : 0;
    setTimeout(() => {
      createWidgetWindow();
      poller.start();
      if (openSettingsOnLaunch) {
        openSettingsWindow();
      }
    }, delayMs);

    app.on('activate', () => {
      showAndFocusWidget();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    poller?.stop();
    spotifyAuth?.cancelLogin();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    providerManager?.dispose?.();
  });

  app.on('window-all-closed', () => {
    // Stay alive in the tray unless the user explicitly quits.
    if (isQuitting) {
      app.quit();
    }
  });
}
