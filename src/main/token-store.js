'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteJson } = require('./config-store');

/**
 * Persists Spotify OAuth tokens.
 * Uses Electron safeStorage when available; falls back to mode-0600 JSON.
 */
class TokenStore {
  constructor(filePath, safeStorage = null) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this.tokens = this._load();
  }

  _canEncrypt() {
    try {
      return Boolean(
        this.safeStorage &&
          typeof this.safeStorage.isEncryptionAvailable === 'function' &&
          this.safeStorage.isEncryptionAvailable()
      );
    } catch {
      return false;
    }
  }

  _load() {
    if (!fs.existsSync(this.filePath)) {
      return null;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.encrypted === true && typeof parsed.payload === 'string') {
        if (!this._canEncrypt()) {
          return null;
        }
        const decrypted = this.safeStorage.decryptString(Buffer.from(parsed.payload, 'base64'));
        return JSON.parse(decrypted);
      }
      if (parsed && typeof parsed.accessToken === 'string') {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  get() {
    return this.tokens ? { ...this.tokens } : null;
  }

  set(tokens) {
    if (!tokens || typeof tokens.accessToken !== 'string') {
      this.clear();
      return null;
    }
    this.tokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken || null,
      expiresAt: Number(tokens.expiresAt) || 0,
      scope: tokens.scope || '',
      tokenType: tokens.tokenType || 'Bearer',
    };

    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });

    if (this._canEncrypt()) {
      const encrypted = this.safeStorage.encryptString(JSON.stringify(this.tokens));
      atomicWriteJson(
        this.filePath,
        { encrypted: true, payload: encrypted.toString('base64') },
        0o600
      );
    } else {
      atomicWriteJson(this.filePath, this.tokens, 0o600);
    }

    return this.get();
  }

  isEncrypted() {
    return this._canEncrypt();
  }

  clear() {
    this.tokens = null;
    try {
      if (fs.existsSync(this.filePath)) {
        fs.unlinkSync(this.filePath);
      }
    } catch {
      // Ignore cleanup error
    }
  }
}

module.exports = {
  TokenStore,
};
