'use strict';

(() => {
  const api = window.widgetAPI;
  if (!api) {
    return;
  }

  const root = document.getElementById('widgetRoot');
  const heartSvg = document.getElementById('heartSvg');
  const heartHitPath = document.getElementById('heartHitPath');
  const heartAdOutline = document.getElementById('heartAdOutline');
  const adCountdown = document.getElementById('adCountdown');
  const flashLeft = document.getElementById('flashLeft');
  const flashRight = document.getElementById('flashRight');
  const artLayerA = document.getElementById('artLayerA');
  const artLayerB = document.getElementById('artLayerB');
  const trackTitle = document.getElementById('trackTitle');
  const trackArtist = document.getElementById('trackArtist');
  const controlBar = document.getElementById('controlBar');
  const iconPlay = document.getElementById('iconPlay');
  const iconPause = document.getElementById('iconPause');
  const toastEl = document.getElementById('toast');

  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnSettings = document.getElementById('btnSettings');
  const btnClose = document.getElementById('btnClose');

  const PROGRESS_PATH_LENGTH = 1000;
  const HEART_CENTER_X = 140;
  const MIN_SIZE = 150;
  const MAX_SIZE = 440;

  let config = {
    size: 260,
    clickThrough: false,
    colorHalo: true,
    heartbeatPulse: true,
  };
  let playback = {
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
    updatedAt: Date.now(),
    statusMessage: 'Play Spotify',
  };

  let activeArtLayer = 0; // 0 = A, 1 = B
  let currentArtUrl = null;
  let lastPointerIgnored = null;
  let supportsHoverForwarding = true;
  let isHovered = false;
  let hoverLeaveTimer = null;
  let toastTimer = null;
  let flashTimer = null;
  let volumeQueueDelta = 0;
  let volumeTimer = null;
  let resizeTimer = null;
  let pendingSize = null;
  let dragState = null;

  function formatTime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) {
      return '0:00';
    }
    const totalSeconds = Math.ceil(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function truncateForHeart(text, heartWidthPx, role = 'title') {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) {
      return '';
    }
    const w = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Number(heartWidthPx) || 260));
    const maxChars =
      role === 'artist'
        ? Math.min(58, Math.max(16, Math.round((w - 42) / 6.6)))
        : Math.min(54, Math.max(14, Math.round((w - 48) / 7.1)));

    if (clean.length <= maxChars) {
      return clean;
    }
    const slice = clean.slice(0, Math.max(1, maxChars - 1));
    const lastSpace = slice.lastIndexOf(' ');
    const cut = lastSpace >= Math.floor(maxChars * 0.62) ? slice.slice(0, lastSpace) : slice;
    return `${cut.replace(/[\s,;:\-–—(]+$/g, '')}…`;
  }

  function renderTrackLabels() {
    if (playback.isAd) {
      return;
    }
    const size = pendingSize || config.size || 260;
    if (playback.hasTrack) {
      trackTitle.textContent = truncateForHeart(playback.title || 'Unknown Track', size, 'title');
      trackArtist.textContent = truncateForHeart(playback.artist || playback.album || 'Spotify', size, 'artist');
      const fullParts = [playback.title, playback.artist].filter(Boolean);
      heartSvg.setAttribute('aria-label', `Now Playing: ${fullParts.join(' — ')}`);
    } else {
      trackTitle.textContent = 'Nothing Playing';
      trackArtist.textContent = truncateForHeart(playback.statusMessage || 'Play Spotify', size, 'artist');
      heartSvg.setAttribute('aria-label', 'Heart Spotify Widget — idle');
    }
  }

  function showToast(message, durationMs = 1500) {
    if (!message) {
      return;
    }
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('is-visible');
    }, durationMs);
  }

  function flashHalf(side) {
    const target = side === 'left' ? flashLeft : flashRight;
    const other = side === 'left' ? flashRight : flashLeft;
    other.classList.remove('is-active');
    target.classList.add('is-active');
    if (flashTimer) {
      clearTimeout(flashTimer);
    }
    flashTimer = setTimeout(() => {
      target.classList.remove('is-active');
    }, 260);
  }

  function sampleDominantColor(imgEl) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        return null;
      }
      ctx.drawImage(imgEl, 0, 0, 16, 16);
      const { data } = ctx.getImageData(0, 0, 16, 16);

      let bestR = 0;
      let bestG = 0;
      let bestB = 0;
      let weightSum = 0;

      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 180) {
          continue;
        }
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        // Favor rich, saturated mid-tones over dark shadows or washed-out whites.
        const weight = 0.2 + sat * 2.2 * (luma > 0.12 && luma < 0.9 ? 1 : 0.25);
        bestR += r * weight;
        bestG += g * weight;
        bestB += b * weight;
        weightSum += weight;
      }

      if (weightSum <= 0) {
        return null;
      }
      return `rgba(${Math.round(bestR / weightSum)}, ${Math.round(bestG / weightSum)}, ${Math.round(bestB / weightSum)}, 0.48)`;
    } catch {
      return null;
    }
  }

  function updateArtCrossfade(nextUrl) {
    if (nextUrl === currentArtUrl) {
      return;
    }
    currentArtUrl = nextUrl || null;

    if (!currentArtUrl) {
      artLayerA.classList.remove('is-visible');
      artLayerB.classList.remove('is-visible');
      root.classList.remove('has-art');
      document.documentElement.style.setProperty('--halo-color', 'rgba(255, 82, 143, 0.36)');
      return;
    }

    const incoming = activeArtLayer === 0 ? artLayerB : artLayerA;
    const outgoing = activeArtLayer === 0 ? artLayerA : artLayerB;
    activeArtLayer = activeArtLayer === 0 ? 1 : 0;

    const expectedUrl = currentArtUrl;
    const applyLoadedImage = (imgForColor) => {
      if (currentArtUrl !== expectedUrl) {
        return;
      }
      if (imgForColor) {
        const halo = sampleDominantColor(imgForColor);
        if (halo) {
          document.documentElement.style.setProperty('--halo-color', halo);
        }
      }
      incoming.setAttribute('href', expectedUrl);
      incoming.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', expectedUrl);
      requestAnimationFrame(() => {
        incoming.classList.add('is-visible');
        outgoing.classList.remove('is-visible');
        root.classList.add('has-art');
      });
    };

    // Try loading with anonymous CORS first so we can extract the album halo color.
    const corsLoader = new Image();
    corsLoader.crossOrigin = 'anonymous';
    corsLoader.onload = () => applyLoadedImage(corsLoader);
    corsLoader.onerror = () => {
      const plainLoader = new Image();
      plainLoader.onload = () => applyLoadedImage(null);
      plainLoader.onerror = () => {
        if (currentArtUrl !== expectedUrl) {
          return;
        }
        outgoing.classList.remove('is-visible');
        root.classList.remove('has-art');
      };
      plainLoader.src = expectedUrl;
    };
    corsLoader.src = expectedUrl;
  }

  function renderProgress() {
    if (playback.isAd) {
      if (playback.durationMs > 0) {
        const elapsed = playback.isPlaying ? Math.max(0, Date.now() - (playback.updatedAt || Date.now())) : 0;
        const interpolatedMs = Math.min(playback.durationMs, (playback.progressMs || 0) + elapsed);
        const remainingMs = Math.max(0, playback.durationMs - interpolatedMs);
        const ratio = Math.min(1, Math.max(0, interpolatedMs / playback.durationMs));
        heartAdOutline.style.strokeDashoffset = (PROGRESS_PATH_LENGTH * (1 - ratio)).toFixed(2);
        adCountdown.textContent = formatTime(remainingMs);
      } else {
        heartAdOutline.style.strokeDashoffset = '0';
        adCountdown.textContent = '';
      }
      return;
    }

    heartAdOutline.style.strokeDashoffset = String(PROGRESS_PATH_LENGTH);
    adCountdown.textContent = '';
  }

  function applyConfig(nextConfig) {
    if (!nextConfig) {
      return;
    }
    config = { ...config, ...nextConfig };
    root.classList.toggle('halo-enabled', Boolean(config.colorHalo));
    root.classList.toggle('pulse-enabled', Boolean(config.heartbeatPulse));
    root.classList.toggle('is-click-through', Boolean(config.clickThrough));

    if (config.clickThrough) {
      setHovered(false);
      setIgnoreMouse(true);
    }
    renderTrackLabels();
  }

  function applyPlayback(nextPlayback) {
    if (!nextPlayback) {
      return;
    }
    playback = { ...playback, ...nextPlayback };

    const isAd = Boolean(playback.isAd);
    const hasTrack = Boolean(playback.hasTrack || isAd);
    const isPlaying = Boolean(hasTrack && playback.isPlaying);

    root.classList.toggle('is-ad', isAd);
    root.classList.toggle('has-track', hasTrack && !isAd);
    root.classList.toggle('is-playing', isPlaying);
    root.classList.toggle('is-idle', !hasTrack && !isAd);

    if (isAd) {
      heartSvg.setAttribute('aria-label', 'Spotify Advertisement');
      updateArtCrossfade(null);
    } else if (hasTrack) {
      updateArtCrossfade(playback.albumArtUrl || null);
      renderTrackLabels();
    } else {
      updateArtCrossfade(null);
      renderTrackLabels();
    }

    iconPlay.classList.toggle('hidden', isPlaying);
    iconPause.classList.toggle('hidden', !isPlaying);
    btnPlayPause.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    btnPlayPause.setAttribute('title', isPlaying ? 'Pause' : 'Play');

    renderProgress();
  }

  function setHovered(nextHovered) {
    if (hoverLeaveTimer) {
      clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = null;
    }
    if (nextHovered) {
      isHovered = true;
      root.classList.add('is-hovered');
    } else {
      hoverLeaveTimer = setTimeout(() => {
        isHovered = false;
        root.classList.remove('is-hovered');
      }, 140);
    }
  }

  function setIgnoreMouse(ignore) {
    const effective = config.clickThrough ? true : supportsHoverForwarding ? Boolean(ignore) : false;
    if (lastPointerIgnored === effective) {
      return;
    }
    lastPointerIgnored = effective;
    api.setIgnoreMouse(effective, supportsHoverForwarding);
  }

  function clientToSvgPoint(clientX, clientY) {
    const rect = heartSvg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const point = heartSvg.createSVGPoint();
    point.x = ((clientX - rect.left) / rect.width) * 280;
    point.y = ((clientY - rect.top) / rect.height) * 260;
    return point;
  }

  function isPointInsideHeart(clientX, clientY) {
    const point = clientToSvgPoint(clientX, clientY);
    if (!point) {
      return false;
    }
    if (typeof heartHitPath.isPointInFill === 'function' && heartHitPath.isPointInFill(point)) {
      return true;
    }
    if (typeof heartHitPath.isPointInStroke === 'function' && heartHitPath.isPointInStroke(point)) {
      return true;
    }
    return false;
  }

  function isPointInsideControlBar(clientX, clientY) {
    if (!isHovered || config.clickThrough) {
      return false;
    }
    const rect = controlBar.getBoundingClientRect();
    const pad = 6;
    return (
      clientX >= rect.left - pad &&
      clientX <= rect.right + pad &&
      clientY >= rect.top - pad &&
      clientY <= rect.bottom + pad
    );
  }

  function handlePointerHitTest(clientX, clientY) {
    if (dragState) {
      setIgnoreMouse(false);
      return;
    }
    if (config.clickThrough) {
      setIgnoreMouse(true);
      setHovered(false);
      return;
    }
    const insideHeart = isPointInsideHeart(clientX, clientY);
    const insideControls = isPointInsideControlBar(clientX, clientY);
    const interactive = insideHeart || insideControls;

    setIgnoreMouse(!interactive);
    setHovered(interactive);
  }

  document.addEventListener('pointermove', (event) => {
    if (dragState) {
      api.dragMove();
      return;
    }
    handlePointerHitTest(event.clientX, event.clientY);
  });

  document.addEventListener('mousemove', (event) => {
    if (!dragState) {
      handlePointerHitTest(event.clientX, event.clientY);
    }
  });

  document.addEventListener('mouseleave', () => {
    if (!dragState) {
      setHovered(false);
      setIgnoreMouse(true);
    }
  });

  // Scroll-wheel volume control & Ctrl+Scroll resizing
  document.addEventListener(
    'wheel',
    (event) => {
      if (config.clickThrough || !isPointInsideHeart(event.clientX, event.clientY)) {
        return;
      }
      event.preventDefault();

      if (event.ctrlKey || event.metaKey) {
        const base = pendingSize !== null ? pendingSize : config.size || 260;
        const delta = event.deltaY < 0 ? 14 : -14;
        pendingSize = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(base + delta)));
        showToast(`${pendingSize}px`, 1100);
        renderTrackLabels();
        if (resizeTimer) {
          clearTimeout(resizeTimer);
        }
        resizeTimer = setTimeout(async () => {
          const next = pendingSize;
          pendingSize = null;
          if (next !== null) {
            await api.updateConfig({ size: next });
          }
        }, 120);
        return;
      }

      volumeQueueDelta += event.deltaY < 0 ? 0.05 : -0.05;
      if (volumeTimer) {
        return;
      }
      volumeTimer = setTimeout(async () => {
        const step = volumeQueueDelta;
        volumeQueueDelta = 0;
        volumeTimer = null;
        const res = await api.adjustVolume(step);
        if (res && res.ok && Number.isFinite(res.volume)) {
          showToast(`${res.volume}%`, 1100);
        } else if (res && res.message) {
          showToast(res.message, 1600);
        }
      }, 90);
    },
    { passive: false }
  );

  heartHitPath.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || config.clickThrough) {
      return;
    }
    dragState = { pointerId: event.pointerId };
    root.classList.add('is-dragging');
    api.dragStart();
    try {
      heartHitPath.setPointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
  });

  window.addEventListener('pointerup', (event) => {
    if (!dragState) {
      return;
    }
    dragState = null;
    root.classList.remove('is-dragging');
    api.dragEnd();
    handlePointerHitTest(event.clientX, event.clientY);
  });

  // Split-heart double-click: left half = previous song, right half = next song.
  heartHitPath.addEventListener('dblclick', async (event) => {
    if (event.button !== 0 || config.clickThrough) {
      return;
    }
    const point = clientToSvgPoint(event.clientX, event.clientY);
    if (!point) {
      return;
    }
    const isLeftHalf = point.x < HEART_CENTER_X;
    flashHalf(isLeftHalf ? 'left' : 'right');
    const command = isLeftHalf ? 'previous' : 'next';
    const res = await api.sendPlaybackCommand(command);
    if (res && !res.ok && res.message) {
      showToast(res.message);
    }
  });

  document.addEventListener('contextmenu', (event) => {
    if (config.clickThrough) {
      return;
    }
    if (isPointInsideHeart(event.clientX, event.clientY) || isPointInsideControlBar(event.clientX, event.clientY)) {
      event.preventDefault();
      api.showContextMenu();
    }
  });

  btnPlayPause.addEventListener('click', async () => {
    const res = await api.sendPlaybackCommand('play-pause');
    if (res && !res.ok && res.message) {
      showToast(res.message);
    }
  });
  btnSettings.addEventListener('click', () => api.openSettings());
  btnClose.addEventListener('click', () => api.closeWindow());

  // Smooth interpolation while an ad is playing (white outline + countdown).
  setInterval(() => {
    if (playback.isAd && playback.isPlaying) {
      renderProgress();
    }
  }, 150);

  api.onPlaybackUpdated((next) => applyPlayback(next));
  api.onConfigUpdated((next) => applyConfig(next));

  api.getInitialState().then((initial) => {
    if (!initial) {
      return;
    }
    if (typeof initial.supportsHoverForwarding === 'boolean') {
      supportsHoverForwarding = initial.supportsHoverForwarding;
    }
    applyConfig(initial.config);
    applyPlayback(initial.playback);
  });
})();
