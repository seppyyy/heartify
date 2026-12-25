'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Minimal zero-dependency .env parser.
 * Parses key=value lines, strips optional matching quotes, ignores comments,
 * and never overwrites variables already present in targetEnv.
 */
function parseEnvContent(content) {
  const result = {};
  if (typeof content !== 'string') {
    return result;
  }

  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('export ')) {
      line = line.slice(7).trim();
    }

    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    let value = line.slice(eqIndex + 1).trim();
    const first = value[0];
    if (first === '"' || first === "'") {
      const closingIndex = value.indexOf(first, 1);
      if (closingIndex !== -1) {
        const trailing = value.slice(closingIndex + 1).trim();
        if (!trailing || trailing.startsWith('#')) {
          value = value.slice(1, closingIndex);
          if (first === '"') {
            value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"');
          }
        }
      }
    } else {
      const commentIndex = value.indexOf(' #');
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    result[key] = value;
  }

  return result;
}

function loadEnvFile(filePath, targetEnv = process.env) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return {};
  }
  const content = fs.readFileSync(resolved, 'utf8');
  const parsed = parseEnvContent(content);
  for (const [key, value] of Object.entries(parsed)) {
    if (targetEnv[key] === undefined) {
      targetEnv[key] = value;
    }
  }
  return parsed;
}

module.exports = {
  parseEnvContent,
  loadEnvFile,
};
