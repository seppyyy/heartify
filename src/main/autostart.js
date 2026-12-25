'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function getLinuxAutostartPath() {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'autostart', 'heart-spotify-widget.desktop');
}

function quoteDesktopExecArg(arg) {
  const str = String(arg);
  if (/[\s"'\\$`]/.test(str)) {
    return `"${str.replace(/([\\"$`])/g, '\\$1')}"`;
  }
  return str;
}

function applyLaunchAtLogin({ enabled, app, projectRoot }) {
  const shouldEnable = Boolean(enabled);

  if (process.platform === 'linux') {
    const desktopFile = getLinuxAutostartPath();
    try {
      if (!shouldEnable) {
        if (fs.existsSync(desktopFile)) {
          fs.unlinkSync(desktopFile);
        }
        return { ok: true, enabled: false };
      }

      fs.mkdirSync(path.dirname(desktopFile), { recursive: true });
      const execCmd = [process.execPath, projectRoot].map(quoteDesktopExecArg).join(' ');
      const iconPath = path.join(projectRoot, 'assets', 'icon.png');
      const content = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Heart Spotify Widget',
        'Comment=Frameless heart-shaped Spotify Now Playing widget',
        `Exec=${execCmd}`,
        `Icon=${iconPath}`,
        'Terminal=false',
        'Categories=AudioVideo;Music;',
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n');
      fs.writeFileSync(desktopFile, content, { encoding: 'utf8', mode: 0o644 });
      return { ok: true, enabled: true, path: desktopFile };
    } catch (err) {
      return { ok: false, message: err.message || 'Could not update Linux autostart entry.' };
    }
  }

  try {
    if (app && typeof app.setLoginItemSettings === 'function') {
      app.setLoginItemSettings({ openAtLogin: shouldEnable });
      return { ok: true, enabled: shouldEnable };
    }
  } catch (err) {
    return { ok: false, message: err.message || 'Could not update login item setting.' };
  }
  return { ok: false, message: 'Auto-start is not supported on this platform.' };
}

module.exports = {
  applyLaunchAtLogin,
  getLinuxAutostartPath,
};
