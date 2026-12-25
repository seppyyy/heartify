'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { IPC_CHANNELS, HEART_PATH_D } = require('../src/shared/constants');

const root = path.resolve(__dirname, '..');
const scanDirs = ['src', 'scripts', 'tests'];
const jsFiles = [];

function collectJsFiles(dir) {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(full);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      jsFiles.push(full);
    }
  }
}

for (const rel of scanDirs) {
  collectJsFiles(path.join(root, rel));
}

let errors = 0;

// 1. Syntax check every JS file with Node's parser.
for (const file of jsFiles) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    console.error(`Syntax error in ${path.relative(root, file)}:\n${res.stderr}`);
    errors += 1;
  }
}

// 2. Verify sandboxed preload scripts do not require relative local modules
//    and only reference valid IPC channel strings.
const validChannels = new Set(Object.values(IPC_CHANNELS));
for (const preloadRel of ['src/main/preload.js', 'src/main/settings-preload.js']) {
  const full = path.join(root, preloadRel);
  const content = fs.readFileSync(full, 'utf8');

  if (/require\(['"]\./.test(content)) {
    console.error(`Sandbox violation: ${preloadRel} uses a relative require().`);
    errors += 1;
  }

  const channelMatches = content.match(/['"](?:widget|auth|settings|event):[a-z-]+['"]/g) || [];
  for (const quoted of channelMatches) {
    const ch = quoted.slice(1, -1);
    if (!validChannels.has(ch)) {
      console.error(`Unknown IPC channel "${ch}" in ${preloadRel}`);
      errors += 1;
    }
  }
}

// 3. Verify canonical heart SVG path matches across index.html and preload.js.
const indexHtml = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'src/main/preload.js'), 'utf8');
if (!indexHtml.includes(HEART_PATH_D)) {
  console.error('Heart SVG path drift: src/renderer/index.html does not match HEART_PATH_D.');
  errors += 1;
}
if (!preloadJs.includes(HEART_PATH_D)) {
  console.error('Heart SVG path drift: src/main/preload.js does not match HEART_PATH_D.');
  errors += 1;
}

// 4. Ensure PNG tray/app icons exist.
for (const asset of ['assets/icon.png', 'assets/tray-heart.png', 'assets/icon.svg']) {
  if (!fs.existsSync(path.join(root, asset))) {
    console.error(`Missing asset file: ${asset}`);
    errors += 1;
  }
}

if (errors > 0) {
  console.error(`\nCheck failed with ${errors} error(s).`);
  process.exit(1);
}

console.log(`Checked ${jsFiles.length} JS files, preload sandbox rules, IPC contracts, heart SVG path, and assets: OK`);
