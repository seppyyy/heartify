'use strict';

const {
  SPOTIFY_AUTH_ENDPOINT,
  SPOTIFY_TOKEN_ENDPOINT,
  SPOTIFY_SCOPES,
  buildRedirectUri,
} = require('../../shared/constants');
const { createPkcePair } = require('../pkce');
const { waitForOAuthCallback } = require('./callback-server');

const EXPIRY_BUFFER_MS = 60_000;

class SpotifyAuth {
  constructor({ tokenStore, getConfig, openExternal, fetchImpl = globalThis.fetch, onAuthChange = () => {} }) {
    this.tokenStore = tokenStore;
    this.getConfig = getConfig;
    this.openExternal = openExternal;
    this.fetch = fetchImpl;
    this.onAuthChange = onAuthChange;
    this.pendingCallback = null;
    this.refreshPromise = null;
    this.isAuthorizing = false;
    this.lastError = null;
  }

  getRedirectUri() {
    const config = this.getConfig();
    if (process.env.SPOTIFY_REDIRECT_URI && process.env.SPOTIFY_REDIRECT_URI.trim()) {
      return process.env.SPOTIFY_REDIRECT_URI.trim();
    }
    return buildRedirectUri(config.redirectPort);
  }

  buildAuthorizeUrl({ clientId, redirectUri, codeChallenge, state }) {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      scope: SPOTIFY_SCOPES.join(' '),
      redirect_uri: redirectUri,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
      state,
      show_dialog: 'false',
    });
    return `${SPOTIFY_AUTH_ENDPOINT}?${params.toString()}`;
  }

  getStatus() {
    const tokens = this.tokenStore.get();
    const config = this.getConfig();
    return {
      configured: Boolean(config.spotifyClientId),
      authenticated: Boolean(tokens && tokens.accessToken),
      hasRefreshToken: Boolean(tokens && tokens.refreshToken),
      expiresAt: tokens ? tokens.expiresAt : null,
      authorizing: this.isAuthorizing,
      redirectUri: this.getRedirectUri(),
      encryptedStorage: this.tokenStore.isEncrypted(),
      lastError: this.lastError,
    };
  }

  isAuthenticated() {
    const tokens = this.tokenStore.get();
    return Boolean(tokens && tokens.accessToken);
  }

  async startLogin() {
    const config = this.getConfig();
    const clientId = (config.spotifyClientId || '').trim();
    if (!clientId) {
      this.lastError = 'Enter your Spotify Client ID before connecting.';
      this.onAuthChange(this.getStatus());
      throw new Error(this.lastError);
    }

    if (this.pendingCallback) {
      this.cancelLogin();
    }

    const redirectUri = this.getRedirectUri();
    const parsedRedirect = new URL(redirectUri);
    const port = Number(parsedRedirect.port) || config.redirectPort;
    const callbackPath = parsedRedirect.pathname || '/callback';

    const { codeVerifier, codeChallenge, state } = createPkcePair();
    const authUrl = this.buildAuthorizeUrl({ clientId, redirectUri, codeChallenge, state });

    this.isAuthorizing = true;
    this.lastError = null;
    this.onAuthChange(this.getStatus());

    const waiter = waitForOAuthCallback({
      port,
      callbackPath,
      expectedState: state,
    });
    this.pendingCallback = waiter;

    try {
      await this.openExternal(authUrl);
      const { code } = await waiter.promise;
      await this.exchangeCodeForToken({ code, codeVerifier, clientId, redirectUri });
      this.lastError = null;
      return this.getStatus();
    } catch (err) {
      this.lastError = err.message || 'Spotify login failed.';
      throw err;
    } finally {
      if (this.pendingCallback === waiter) {
        this.pendingCallback = null;
      }
      this.isAuthorizing = false;
      this.onAuthChange(this.getStatus());
    }
  }

  cancelLogin() {
    if (this.pendingCallback) {
      this.pendingCallback.cancel();
      this.pendingCallback = null;
    }
    this.isAuthorizing = false;
    this.onAuthChange(this.getStatus());
  }

  async exchangeCodeForToken({ code, codeVerifier, clientId, redirectUri }) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    });

    const response = await this.fetch(SPOTIFY_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `Token exchange failed (${response.status})`);
    }

    const expiresInMs = (Number(data.expires_in) || 3600) * 1000;
    this.tokenStore.set({
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresAt: Date.now() + expiresInMs,
      scope: data.scope || SPOTIFY_SCOPES.join(' '),
      tokenType: data.token_type || 'Bearer',
    });
    this.onAuthChange(this.getStatus());
  }

  async getValidAccessToken({ forceRefresh = false } = {}) {
    const tokens = this.tokenStore.get();
    if (!tokens || !tokens.accessToken) {
      return null;
    }

    const isExpiring = !tokens.expiresAt || Date.now() >= tokens.expiresAt - EXPIRY_BUFFER_MS;
    if (!forceRefresh && !isExpiring) {
      return tokens.accessToken;
    }

    if (!tokens.refreshToken) {
      if (forceRefresh) {
        this.disconnect();
        return null;
      }
      return tokens.accessToken;
    }

    return this.refreshAccessToken();
  }

  async refreshAccessToken() {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const tokens = this.tokenStore.get();
    const clientId = (this.getConfig().spotifyClientId || '').trim();
    if (!tokens || !tokens.refreshToken || !clientId) {
      return null;
    }

    this.refreshPromise = (async () => {
      try {
        const body = new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refreshToken,
          client_id: clientId,
        });

        const response = await this.fetch(SPOTIFY_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.access_token) {
          if (response.status === 400 || response.status === 401) {
            this.lastError = 'Spotify session expired. Please reconnect.';
            this.tokenStore.clear();
            this.onAuthChange(this.getStatus());
            return null;
          }
          throw new Error(data.error_description || data.error || `Token refresh failed (${response.status})`);
        }

        const expiresInMs = (Number(data.expires_in) || 3600) * 1000;
        const saved = this.tokenStore.set({
          accessToken: data.access_token,
          refreshToken: data.refresh_token || tokens.refreshToken,
          expiresAt: Date.now() + expiresInMs,
          scope: data.scope || tokens.scope,
          tokenType: data.token_type || 'Bearer',
        });
        this.lastError = null;
        this.onAuthChange(this.getStatus());
        return saved.accessToken;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  disconnect() {
    this.cancelLogin();
    this.tokenStore.clear();
    this.lastError = null;
    this.onAuthChange(this.getStatus());
  }
}

module.exports = {
  SpotifyAuth,
};
