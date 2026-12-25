'use strict';

(() => {
  const api = window.settingsAPI;
  if (!api) {
    return;
  }

  const els = {
    authBadge: document.getElementById('authBadge'),
    clientIdInput: document.getElementById('clientIdInput'),
    redirectPortInput: document.getElementById('redirectPortInput'),
    redirectUriCode: document.getElementById('redirectUriCode'),
    copyUriBtn: document.getElementById('copyUriBtn'),
    saveSpotifyBtn: document.getElementById('saveSpotifyBtn'),
    connectBtn: document.getElementById('connectBtn'),
    cancelAuthBtn: document.getElementById('cancelAuthBtn'),
    disconnectBtn: document.getElementById('disconnectBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    authMessage: document.getElementById('authMessage'),
    providerModeSelect: document.getElementById('providerModeSelect'),
    mprisPlayerInput: document.getElementById('mprisPlayerInput'),
    pollIntervalInput: document.getElementById('pollIntervalInput'),
    sizeRange: document.getElementById('sizeRange'),
    sizeValue: document.getElementById('sizeValue'),
    presetSmallBtn: document.getElementById('presetSmallBtn'),
    presetMedBtn: document.getElementById('presetMedBtn'),
    presetLargeBtn: document.getElementById('presetLargeBtn'),
    opacityRange: document.getElementById('opacityRange'),
    opacityValue: document.getElementById('opacityValue'),
    windowLayerSelect: document.getElementById('windowLayerSelect'),
    colorHaloCheck: document.getElementById('colorHaloCheck'),
    heartbeatPulseCheck: document.getElementById('heartbeatPulseCheck'),
    launchAtLoginCheck: document.getElementById('launchAtLoginCheck'),
    skipTaskbarCheck: document.getElementById('skipTaskbarCheck'),
    clickThroughCheck: document.getElementById('clickThroughCheck'),
    resetPosBtn: document.getElementById('resetPosBtn'),
    openSpotifyBtn: document.getElementById('openSpotifyBtn'),
    envInfo: document.getElementById('envInfo'),
    hotkeyHint: document.getElementById('hotkeyHint'),
  };

  function setStatus(text, tone = '') {
    els.authMessage.textContent = text || '';
    els.authMessage.className = 'status-note' + (tone ? ` ${tone}` : '');
  }

  function buildUri(port) {
    const safe = Math.min(65535, Math.max(1024, Math.trunc(Number(port) || 43821)));
    return `http://127.0.0.1:${safe}/callback`;
  }

  function renderConfig(cfg) {
    if (!cfg) {
      return;
    }
    if (document.activeElement !== els.clientIdInput) {
      els.clientIdInput.value = cfg.spotifyClientId || '';
    }
    if (document.activeElement !== els.redirectPortInput) {
      els.redirectPortInput.value = cfg.redirectPort || 43821;
    }
    els.redirectUriCode.textContent = buildUri(cfg.redirectPort);
    els.providerModeSelect.value = cfg.providerMode || 'auto';
    if (document.activeElement !== els.mprisPlayerInput) {
      els.mprisPlayerInput.value = cfg.mprisPlayer ?? 'spotify';
    }
    if (document.activeElement !== els.pollIntervalInput) {
      els.pollIntervalInput.value = cfg.pollIntervalMs || 2500;
    }

    els.sizeRange.value = String(cfg.size || 260);
    els.sizeValue.textContent = `${Math.round(cfg.size || 260)} px`;

    const op = Number.isFinite(cfg.opacity) ? cfg.opacity : 1;
    els.opacityRange.value = String(op);
    els.opacityValue.textContent = `${Math.round(op * 100)}%`;

    els.windowLayerSelect.value = cfg.windowLayer || (cfg.alwaysOnTop === false ? 'normal' : 'top');
    els.colorHaloCheck.checked = cfg.colorHalo !== false;
    els.heartbeatPulseCheck.checked = cfg.heartbeatPulse !== false;
    els.launchAtLoginCheck.checked = Boolean(cfg.launchAtLogin);
    els.skipTaskbarCheck.checked = Boolean(cfg.skipTaskbar);
    els.clickThroughCheck.checked = Boolean(cfg.clickThrough);

    const hotkeyLabel = String(cfg.toggleHotkey || 'CommandOrControl+Shift+H').replace(
      'CommandOrControl',
      'Ctrl'
    );
    els.hotkeyHint.textContent = `Unlock click-through: ${hotkeyLabel}`;
  }

  function renderAuth(auth) {
    if (!auth) {
      return;
    }
    if (auth.redirectUri) {
      els.redirectUriCode.textContent = auth.redirectUri;
    }
    if (auth.authorizing) {
      els.authBadge.textContent = 'Waiting for browser…';
      els.authBadge.className = 'badge warn';
      els.connectBtn.disabled = true;
      els.cancelAuthBtn.classList.remove('hidden');
      els.disconnectBtn.classList.add('hidden');
    } else if (auth.authenticated) {
      els.authBadge.textContent = auth.encryptedStorage ? 'Connected (encrypted)' : 'Connected';
      els.authBadge.className = 'badge ok';
      els.connectBtn.disabled = false;
      els.connectBtn.textContent = 'Reconnect Spotify';
      els.cancelAuthBtn.classList.add('hidden');
      els.disconnectBtn.classList.remove('hidden');
    } else {
      els.authBadge.textContent = auth.configured ? 'Ready to Connect' : 'Not Configured';
      els.authBadge.className = auth.configured ? 'badge warn' : 'badge';
      els.connectBtn.disabled = false;
      els.connectBtn.textContent = 'Connect Spotify';
      els.cancelAuthBtn.classList.add('hidden');
      els.disconnectBtn.classList.add('hidden');
    }

    if (auth.lastError) {
      setStatus(auth.lastError, 'error');
    }
  }

  async function saveSpotifySettings() {
    const spotifyClientId = els.clientIdInput.value.trim();
    const redirectPort = Number(els.redirectPortInput.value) || 43821;
    const cfg = await api.updateConfig({ spotifyClientId, redirectPort });
    renderConfig(cfg);
    setStatus('Saved Spotify settings.', 'ok');
    return cfg;
  }

  els.redirectPortInput.addEventListener('input', () => {
    els.redirectUriCode.textContent = buildUri(els.redirectPortInput.value);
  });

  els.saveSpotifyBtn.addEventListener('click', () => {
    saveSpotifySettings();
  });

  els.copyUriBtn.addEventListener('click', async () => {
    await api.copyText(els.redirectUriCode.textContent.trim());
    setStatus('Copied redirect URI to clipboard.', 'ok');
  });

  els.connectBtn.addEventListener('click', async () => {
    await saveSpotifySettings();
    setStatus('Opening browser for Spotify PKCE authorization…');
    const result = await api.startSpotifyAuth();
    if (result && result.ok) {
      setStatus('Spotify connected!', 'ok');
    } else if (result && result.error) {
      setStatus(result.error, 'error');
    }
    if (result && result.status) {
      renderAuth(result.status);
    }
  });

  els.cancelAuthBtn.addEventListener('click', async () => {
    const res = await api.cancelSpotifyAuth();
    setStatus('Login cancelled.');
    renderAuth(res?.status);
  });

  els.disconnectBtn.addEventListener('click', async () => {
    const res = await api.disconnectSpotify();
    setStatus('Disconnected Spotify.');
    renderAuth(res?.status);
  });

  els.refreshBtn.addEventListener('click', async () => {
    await api.refreshPlayback();
    setStatus('Refreshed playback state.', 'ok');
  });

  els.providerModeSelect.addEventListener('change', () => {
    api.updateConfig({ providerMode: els.providerModeSelect.value });
  });

  els.mprisPlayerInput.addEventListener('change', () => {
    api.updateConfig({ mprisPlayer: els.mprisPlayerInput.value.trim() });
  });

  els.pollIntervalInput.addEventListener('change', () => {
    api.updateConfig({ pollIntervalMs: Number(els.pollIntervalInput.value) || 2500 });
  });

  els.sizeRange.addEventListener('input', () => {
    els.sizeValue.textContent = `${els.sizeRange.value} px`;
  });
  els.sizeRange.addEventListener('change', () => {
    api.updateConfig({ size: Number(els.sizeRange.value) });
  });

  els.opacityRange.addEventListener('input', () => {
    els.opacityValue.textContent = `${Math.round(Number(els.opacityRange.value) * 100)}%`;
  });
  els.opacityRange.addEventListener('change', () => {
    api.updateConfig({ opacity: Number(els.opacityRange.value) });
  });

  els.presetSmallBtn.addEventListener('click', () => api.updateConfig({ size: 190 }));
  els.presetMedBtn.addEventListener('click', () => api.updateConfig({ size: 260 }));
  els.presetLargeBtn.addEventListener('click', () => api.updateConfig({ size: 340 }));

  els.windowLayerSelect.addEventListener('change', () => {
    api.updateConfig({ windowLayer: els.windowLayerSelect.value });
  });
  els.colorHaloCheck.addEventListener('change', () => {
    api.updateConfig({ colorHalo: els.colorHaloCheck.checked });
  });
  els.heartbeatPulseCheck.addEventListener('change', () => {
    api.updateConfig({ heartbeatPulse: els.heartbeatPulseCheck.checked });
  });
  els.launchAtLoginCheck.addEventListener('change', () => {
    api.updateConfig({ launchAtLogin: els.launchAtLoginCheck.checked });
  });
  els.skipTaskbarCheck.addEventListener('change', () => {
    api.updateConfig({ skipTaskbar: els.skipTaskbarCheck.checked });
  });
  els.clickThroughCheck.addEventListener('change', () => {
    api.updateConfig({ clickThrough: els.clickThroughCheck.checked });
  });

  els.resetPosBtn.addEventListener('click', async () => {
    await api.resetPosition();
    setStatus('Widget centered on your primary display.', 'ok');
  });

  els.openSpotifyBtn.addEventListener('click', () => {
    api.openSpotify();
  });

  api.onConfigUpdated((cfg) => renderConfig(cfg));
  api.onAuthUpdated((auth) => renderAuth(auth));

  api.getState().then((state) => {
    if (!state) {
      return;
    }
    renderConfig(state.config);
    renderAuth(state.auth);
    const session = state.sessionType ? ` (${state.sessionType})` : '';
    els.envInfo.textContent = `Platform: ${state.platform}${session}`;
  });
})();
