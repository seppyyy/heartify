'use strict';

function formatTimeMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function computeProgressRatio(progressMs, durationMs) {
  if (!Number.isFinite(progressMs) || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, progressMs / durationMs));
}

function isSafeExternalUrl(url) {
  if (typeof url !== 'string' || !url.trim()) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'spotify:';
  } catch {
    return false;
  }
}

/**
 * Computes a clean maximum character limit for song/artist labels based on the
 * current heart width so long titles truncate gracefully with an ellipsis.
 */
function getMaxCharsForHeartSize(heartWidthPx, role = 'title') {
  const width = Math.min(440, Math.max(150, Number(heartWidthPx) || 260));
  if (role === 'artist') {
    return Math.min(58, Math.max(16, Math.round((width - 42) / 6.6)));
  }
  return Math.min(54, Math.max(14, Math.round((width - 48) / 7.1)));
}

function truncateForHeartSize(text, heartWidthPx, role = 'title') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return '';
  }
  const maxChars = getMaxCharsForHeartSize(heartWidthPx, role);
  if (clean.length <= maxChars) {
    return clean;
  }
  const slice = clean.slice(0, Math.max(1, maxChars - 1));
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxChars * 0.62) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,;:\-–—(]+$/g, '')}…`;
}

module.exports = {
  formatTimeMs,
  computeProgressRatio,
  isSafeExternalUrl,
  getMaxCharsForHeartSize,
  truncateForHeartSize,
};
