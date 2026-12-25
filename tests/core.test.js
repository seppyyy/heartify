'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  HEART_PATH_D,
  getWindowDimensions,
  buildRedirectUri,
} = require('../src/shared/constants');
const {
  formatTimeMs,
  computeProgressRatio,
  isSafeExternalUrl,
  getMaxCharsForHeartSize,
  truncateForHeartSize,
} = require('../src/shared/formatters');
const { parseEnvContent } = require('../src/main/env-loader');
const { ConfigStore, sanitizeConfig } = require('../src/main/config-store');
const { createPkcePair, generateCodeChallenge, safeEqualString } = require('../src/main/pkce');
const { TokenStore } = require('../src/main/token-store');
const { waitForOAuthCallback } = require('../src/main/auth/callback-server');
const { SpotifyAuth } = require('../src/main/auth/spotify-auth');
const { normalizeSpotifyPlayback, parseRetryAfterMs, SpotifyApiProvider } = require('../src/main/providers/spotify-provider');
const { parseMprisOutput, FIELD_SEP } = require('../src/main/providers/mpris-adapter');
const { parseSmtcJson } = require('../src/main/providers/smtc-adapter');
const { ProviderManager } = require('../src/main/providers/provider-manager');
const { calculateNextDelay } = require('../src/main/playback-poller');

test('shared constants and formatters behave cleanly', () => {
  assert.ok(HEART_PATH_D.startsWith('M 140 218'));
  const dims = getWindowDimensions(260);
  assert.equal(dims.width, 260);
  assert.ok(dims.height > 260);
  assert.equal(buildRedirectUri(43821), 'http://127.0.0.1:43821/callback');
  assert.equal(buildRedirectUri(80), 'http://127.0.0.1:1024/callback');

  assert.equal(formatTimeMs(0), '0:00');
  assert.equal(formatTimeMs(125400), '2:05');
  assert.equal(computeProgressRatio(50000, 100000), 0.5);
  assert.equal(computeProgressRatio(120000, 100000), 1);
  assert.equal(isSafeExternalUrl('spotify:track:123'), true);
  assert.equal(isSafeExternalUrl('https://open.spotify.com/track/123'), true);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);

  // Size-aware song truncation scales cleanly with heart size
  const smallMax = getMaxCharsForHeartSize(160, 'title');
  const largeMax = getMaxCharsForHeartSize(400, 'title');
  assert.ok(largeMax > smallMax);
  const longTitle = 'I Wrote a Really Long Indie Song Title About Late Night Drives';
  const smallTrunc = truncateForHeartSize(longTitle, 160, 'title');
  const largeTrunc = truncateForHeartSize(longTitle, 400, 'title');
  assert.ok(smallTrunc.endsWith('…'));
  assert.ok(smallTrunc.length < largeTrunc.length);
  assert.equal(truncateForHeartSize('Short Song', 260, 'title'), 'Short Song');
});

test('parseEnvContent handles quotes, export, and comments', () => {
  const parsed = parseEnvContent(`
    # comment
    SPOTIFY_CLIENT_ID="abc123"
    export SPOTIFY_REDIRECT_PORT=44000
    MPRIS_PLAYER='spotify' # inline comment
    EMPTY=
  `);
  assert.equal(parsed.SPOTIFY_CLIENT_ID, 'abc123');
  assert.equal(parsed.SPOTIFY_REDIRECT_PORT, '44000');
  assert.equal(parsed.MPRIS_PLAYER, 'spotify');
  assert.equal(parsed.EMPTY, '');
});

test('ConfigStore persists atomically and clamps invalid values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heart-widget-cfg-'));
  const file = path.join(dir, 'config.json');
  try {
    const store = new ConfigStore(file, { SPOTIFY_CLIENT_ID: 'env-client' });
    assert.equal(store.get('spotifyClientId'), 'env-client');

    store.update({ size: 999, opacity: 0.1, position: { x: 120.4, y: 240.9 }, alwaysOnTop: false });
    assert.equal(store.get('size'), 440);
    assert.equal(store.get('opacity'), 0.25);
    assert.deepEqual(store.get('position'), { x: 120, y: 241 });
    assert.equal(store.get('alwaysOnTop'), false);

    const reloaded = new ConfigStore(file, {});
    assert.equal(reloaded.get('size'), 440);
    assert.equal(reloaded.get('alwaysOnTop'), false);
    assert.equal(reloaded.get('spotifyClientId'), 'env-client');

    const bad = sanitizeConfig({ providerMode: 'invalid', pollIntervalMs: 100 });
    assert.equal(bad.providerMode, 'auto');
    assert.equal(bad.pollIntervalMs, 1500);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PKCE generator produces RFC 7636 compatible verifier and challenge', () => {
  const { codeVerifier, codeChallenge, state } = createPkcePair();
  assert.ok(codeVerifier.length >= 43 && codeVerifier.length <= 128);
  assert.match(codeVerifier, /^[A-Za-z0-9\-_]+$/);
  assert.equal(codeChallenge, generateCodeChallenge(codeVerifier));
  assert.ok(state.length >= 24);
  assert.equal(safeEqualString(state, state), true);
  assert.equal(safeEqualString(state, `${state}x`), false);
});

test('TokenStore persists plaintext mode-0600 and encrypted payloads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heart-widget-tok-'));
  const file = path.join(dir, 'tokens.json');
  try {
    const plainStore = new TokenStore(file, null);
    plainStore.set({ accessToken: 'a1', refreshToken: 'r1', expiresAt: 123456 });
    const reloaded = new TokenStore(file, null);
    assert.equal(reloaded.get().accessToken, 'a1');
    assert.equal(reloaded.get().refreshToken, 'r1');

    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (str) => Buffer.from(`enc:${str}`, 'utf8'),
      decryptString: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
    };
    const encStore = new TokenStore(file, mockSafeStorage);
    encStore.set({ accessToken: 'secret-token', refreshToken: 'secret-refresh', expiresAt: 999999 });
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(disk.encrypted, true);
    const encReloaded = new TokenStore(file, mockSafeStorage);
    assert.equal(encReloaded.get().accessToken, 'secret-token');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('callback server validates CSRF state and returns authorization code', async () => {
  const port = 45821;
  const waiter = waitForOAuthCallback({ port, expectedState: 'good-state', timeoutMs: 5000 });
  const res = await fetch(`http://127.0.0.1:${port}/callback?code=auth123&state=good-state`);
  assert.equal(res.status, 200);
  const result = await waiter.promise;
  assert.equal(result.code, 'auth123');
  assert.equal(result.state, 'good-state');

  const badWaiter = waitForOAuthCallback({ port: 45822, expectedState: 'expected', timeoutMs: 5000 });
  const badAssertion = assert.rejects(() => badWaiter.promise, /state mismatch/i);
  const badRes = await fetch('http://127.0.0.1:45822/callback?code=auth123&state=wrong');
  assert.equal(badRes.status, 400);
  await badAssertion;
});

test('SpotifyAuth refreshes expired tokens and preserves refresh_token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heart-widget-auth-'));
  try {
    const tokenStore = new TokenStore(path.join(dir, 'tokens.json'), null);
    tokenStore.set({
      accessToken: 'old-access',
      refreshToken: 'orig-refresh',
      expiresAt: Date.now() - 1000,
    });

    const mockFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'new-access', expires_in: 3600 }),
    });

    const auth = new SpotifyAuth({
      tokenStore,
      getConfig: () => ({ spotifyClientId: 'cid-123', redirectPort: 43821 }),
      openExternal: async () => {},
      fetchImpl: mockFetch,
    });

    const token = await auth.getValidAccessToken();
    assert.equal(token, 'new-access');
    assert.equal(tokenStore.get().refreshToken, 'orig-refresh');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Spotify API normalization, 429 Retry-After, and 401 retry work', async () => {
  const normalized = normalizeSpotifyPlayback({
    is_playing: true,
    progress_ms: 42000,
    item: {
      id: 'trk1',
      type: 'track',
      name: 'Midnight Heart',
      duration_ms: 210000,
      artists: [{ name: 'Artist A' }, { name: 'Artist B' }],
      album: {
        name: 'Late Nights',
        images: [
          { width: 640, url: 'https://img/640.jpg' },
          { width: 300, url: 'https://img/300.jpg' },
          { width: 64, url: 'https://img/64.jpg' },
        ],
      },
      external_urls: { spotify: 'https://open.spotify.com/track/trk1' },
      uri: 'spotify:track:trk1',
    },
  });
  assert.equal(normalized.title, 'Midnight Heart');
  assert.equal(normalized.artist, 'Artist A, Artist B');
  assert.equal(normalized.albumArtUrl, 'https://img/640.jpg');
  assert.equal(parseRetryAfterMs('7'), 7000);

  let calls = 0;
  const mockAuth = {
    isAuthenticated: () => true,
    getValidAccessToken: async ({ forceRefresh }) => (forceRefresh ? 'fresh' : 'stale'),
  };
  const provider = new SpotifyApiProvider({
    auth: mockAuth,
    fetchImpl: async (_url, opts) => {
      calls += 1;
      if (opts.headers.Authorization === 'Bearer stale') {
        return { status: 401, ok: false };
      }
      return { status: 204, ok: true };
    },
  });
  const state = await provider.getPlaybackState();
  assert.equal(calls, 2);
  assert.equal(state.connected, true);
  assert.equal(state.hasTrack, false);
});

test('MPRIS and SMTC parsers normalize playback fields accurately', () => {
  const line = [
    'Playing',
    'spotify:track:abc',
    'Song | With | Pipes',
    'Test Artist',
    'Test Album',
    'https://i.scdn.co/image/abc',
    '15000000',
    '180000000',
    'https://open.spotify.com/track/abc',
  ].join(FIELD_SEP);

  const mpris = parseMprisOutput(line);
  assert.equal(mpris.source, 'mpris');
  assert.equal(mpris.isPlaying, true);
  assert.equal(mpris.title, 'Song | With | Pipes');
  assert.equal(mpris.progressMs, 15000);
  assert.equal(mpris.durationMs, 180000);

  const smtc = parseSmtcJson(
    JSON.stringify({
      sourceApp: 'Spotify.exe',
      title: 'Win Track',
      artist: 'Win Artist',
      status: 'Paused',
      positionMs: 30000,
      durationMs: 200000,
    })
  );
  assert.equal(smtc.source, 'smtc');
  assert.equal(smtc.isPlaying, false);
  assert.equal(smtc.hasTrack, true);
  assert.equal(smtc.title, 'Win Track');

  // Ad detection via MPRIS trackid and Spotify Web API currently_playing_type
  const adLine = [
    'Playing',
    '/com/spotify/ad/abc123',
    'Advertisement',
    '',
    '',
    '',
    '5000000',
    '30000000',
    '',
  ].join(FIELD_SEP);
  const mprisAd = parseMprisOutput(adLine);
  assert.equal(mprisAd.isAd, true);
  assert.equal(mprisAd.title, 'AD');
  assert.equal(mprisAd.albumArtUrl, null);
  assert.equal(mprisAd.progressMs, 5000);
  assert.equal(mprisAd.durationMs, 30000);

  const apiAd = normalizeSpotifyPlayback({
    currently_playing_type: 'ad',
    is_playing: true,
    progress_ms: 8000,
    item: null,
  });
  assert.equal(apiAd.isAd, true);
  assert.equal(apiAd.title, 'AD');
  assert.equal(apiAd.progressMs, 8000);
});

test('ProviderManager auto mode falls back cleanly to local provider', async () => {
  const manager = new ProviderManager({
    spotifyProvider: { isAvailable: async () => false },
    localProvider: {
      isAvailable: async () => true,
      getPlaybackState: async () => ({ source: 'mpris', hasTrack: true, isPlaying: true, title: 'Local Song' }),
      playPause: async () => ({ ok: true }),
    },
    getConfig: () => ({ providerMode: 'auto' }),
  });

  const state = await manager.getPlaybackState();
  assert.equal(state.source, 'mpris');
  assert.equal(state.title, 'Local Song');
  const cmd = await manager.sendCommand('play-pause');
  assert.equal(cmd.ok, true);
});

test('calculateNextDelay adapts for playing, paused, idle, errors, and 429', () => {
  assert.equal(calculateNextDelay({ state: { hasTrack: true, isPlaying: true }, baseIntervalMs: 2500, consecutiveErrors: 0 }), 2500);
  assert.equal(calculateNextDelay({ state: { hasTrack: true, isPlaying: false }, baseIntervalMs: 2500, consecutiveErrors: 0 }), 6000);
  assert.equal(calculateNextDelay({ state: { hasTrack: false, isPlaying: false }, baseIntervalMs: 2500, consecutiveErrors: 0 }), 10000);
  assert.equal(calculateNextDelay({ state: { retryAfterMs: 12000 }, baseIntervalMs: 2500, consecutiveErrors: 1 }), 12000);
  assert.equal(calculateNextDelay({ state: { error: true }, baseIntervalMs: 2500, consecutiveErrors: 2 }), 10000);
  assert.equal(calculateNextDelay({ state: { error: true }, baseIntervalMs: 2500, consecutiveErrors: 10 }), 30000);
});
