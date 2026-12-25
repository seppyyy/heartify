'use strict';

const http = require('node:http');
const { safeEqualString } = require('../pkce');

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderStatusPage({ ok, title, message }) {
  const accent = ok ? '#1ed760' : '#ff5e8a';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at top, #281526 0%, #0e0b12 65%);
      color: #f7f4f8;
      padding: 24px;
    }
    .card {
      max-width: 420px;
      width: 100%;
      text-align: center;
      padding: 36px 28px;
      border-radius: 24px;
      background: rgba(24, 18, 30, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    svg { width: 58px; height: 58px; margin-bottom: 16px; filter: drop-shadow(0 0 18px ${accent}66); }
    h1 { margin: 0 0 10px; font-size: 22px; font-weight: 700; }
    p { margin: 0; color: #c8bfd0; line-height: 1.5; font-size: 14px; }
  </style>
</head>
<body>
  <main class="card">
    <svg viewBox="0 0 280 260" aria-hidden="true">
      <path d="M 140 218 C 132 212 42 154 36 96 C 32 58 62 30 96 30 C 117 30 132 42 140 58 C 148 42 163 30 184 30 C 218 30 248 58 244 96 C 238 154 148 212 140 218 Z" fill="${accent}" />
    </svg>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </main>
</body>
</html>`;
}

/**
 * Starts a short-lived loopback HTTP server on 127.0.0.1 to capture Spotify's
 * Authorization Code redirect.
 */
function waitForOAuthCallback({
  port,
  callbackPath = '/callback',
  expectedState,
  timeoutMs = 180000,
}) {
  let server = null;
  let timer = null;
  let settled = false;
  let rejectFn = null;

  const cleanup = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (server) {
      const closing = server;
      server = null;
      try {
        closing.closeAllConnections?.();
      } catch {
        // Older Node versions may not expose closeAllConnections
      }
      closing.close(() => {});
    }
  };

  const promise = new Promise((resolve, reject) => {
    rejectFn = reject;

    const finish = (err, value) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (err) {
        reject(err);
      } else {
        resolve(value);
      }
    };

    server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      if (reqUrl.pathname !== callbackPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const error = reqUrl.searchParams.get('error');
      const code = reqUrl.searchParams.get('code');
      const state = reqUrl.searchParams.get('state');

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderStatusPage({
            ok: false,
            title: 'Connection Cancelled',
            message: `Spotify returned: ${error}. You can close this tab and try again.`,
          })
        );
        finish(new Error(`Spotify authorization failed: ${error}`));
        return;
      }

      if (!state || !safeEqualString(state, expectedState)) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderStatusPage({
            ok: false,
            title: 'Invalid State',
            message: 'The authorization response failed CSRF verification. Please retry from the widget.',
          })
        );
        finish(new Error('OAuth state mismatch'));
        return;
      }

      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderStatusPage({
            ok: false,
            title: 'Missing Authorization Code',
            message: 'Spotify did not return an authorization code. Please retry from the widget.',
          })
        );
        finish(new Error('Missing authorization code'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderStatusPage({
          ok: true,
          title: 'Spotify Connected',
          message: 'Your heart widget is now linked to Spotify. You can close this browser tab.',
        })
      );
      finish(null, { code, state });
    });

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        finish(new Error(`Callback port ${port} is already in use. Change the port in Settings.`));
      } else {
        finish(err);
      }
    });

    server.listen(port, '127.0.0.1');

    timer = setTimeout(() => {
      finish(new Error('Spotify login timed out after 3 minutes.'));
    }, timeoutMs);
  });

  return {
    promise,
    cancel() {
      if (!settled) {
        settled = true;
        cleanup();
        rejectFn?.(new Error('Spotify login cancelled.'));
      }
    },
  };
}

module.exports = {
  waitForOAuthCallback,
  renderStatusPage,
};
