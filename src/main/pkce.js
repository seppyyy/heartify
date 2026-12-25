'use strict';

const crypto = require('node:crypto');

function base64UrlEncode(buffer) {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Generates a RFC 7636 PKCE verifier (86 chars from 64 random bytes).
 */
function generateCodeVerifier(byteLength = 64) {
  return base64UrlEncode(crypto.randomBytes(byteLength));
}

function generateCodeChallenge(verifier) {
  const hash = crypto.createHash('sha256').update(verifier, 'ascii').digest();
  return base64UrlEncode(hash);
}

function generateState(byteLength = 24) {
  return base64UrlEncode(crypto.randomBytes(byteLength));
}

function createPkcePair() {
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);
  const state = generateState();
  return { codeVerifier, codeChallenge, state };
}

function safeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  base64UrlEncode,
  generateCodeVerifier,
  generateCodeChallenge,
  generateState,
  createPkcePair,
  safeEqualString,
};
