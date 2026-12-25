# Heart Spotify Widget

A frameless, truly transparent, heart-shaped **"Now Playing"** desktop widget built with **Electron**. Album art fills an SVG heart mask with smooth crossfade transitions, surrounded by a subtle breathing glow and a thin heart-contour progress ring.

Zero rectangular corners or hitboxes: the renderer tests pointer coordinates directly against the SVG heart path (`isPointInFill` / `isPointInStroke`) and toggles `setIgnoreMouseEvents(true, { forward: true })` outside the heart and hover control pill.

---

## Features

- **Frameless Heart Window**: `transparent: true`, `frame: false`, `skipTaskbar: true`, `hasShadow: false`, configurable `alwaysOnTop`, geometric SVG heart hit-testing, and pointer-based drag-to-move anywhere on the heart.
- **Click-Through Lock + Tray Recovery**: Compact hover control bar (Previous, Play/Pause, Next, Open Spotify, Click-Through Lock, Settings, Minimize, Close), native right-click context menu, system tray menu, and global unlock hotkey (`Ctrl+Shift+H` / `Cmd+Shift+H`).
- **Spotify Web API (PKCE)**: Full Authorization Code + PKCE flow with CSRF `state` verification, local `127.0.0.1` callback server, proactive & reactive token refresh, `429 Retry-After` backoff, and encrypted token storage via Electron `safeStorage` (falls back to `0600` JSON when OS keyring is unavailable).
- **Local Fallback Adapter**: Clean provider interface with automatic fallback to **Linux MPRIS** (`playerctl`) and a best-effort **Windows SMTC** PowerShell/WinRT adapter when Spotify API credentials are not configured yet.
- **Smart Polling**: Polls every 2.5s while playing (configurable 1.5–10s), smoothly interpolates progress client-side, backs off to 6s when paused and 10s when idle, and applies exponential backoff (up to 30s) on errors.
- **Persistent Config**: Atomically persists window position (with off-screen monitor clamping), size, opacity, glow, progress ring, provider mode, and always-on-top state to `config.json` in Electron's `userData` directory.

---

## Quick Start

Requires **Node.js 20+**.

```bash
npm install
npm start
```

Optional Linux display-server launchers:

```bash
npm run start:x11      # Force X11 backend with transparent visuals
npm run start:wayland  # Force native Wayland Ozone backend with transparent visuals
```

Verify syntax, sandbox preload rules, IPC contracts, and unit tests:

```bash
npm run check
npm test
```

Regenerate PNG app/tray icons (zero external Python packages required):

```bash
npm run generate:icons
```

Package installers/binaries with `electron-builder`:

```bash
npm run pack   # Unpacked directory build
npm run dist   # Platform installer/AppImage/dmg
```

---

## Spotify Developer Dashboard Setup

This widget uses **Authorization Code + PKCE** — no Client Secret is required or stored.

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and sign in.
2. Click **Create app**.
3. Fill in an app name and description.
4. Under **Redirect URIs**, add the exact loopback address:
   ```
   http://127.0.0.1:43821/callback
   ```
   > **Important:** Spotify requires `127.0.0.1` rather than `localhost` for local loopback redirect URIs. If you change the callback port in `.env` or Settings, update the Redirect URI in your Spotify app to match exactly.
5. Select **Web API** under *Which API/SDKs are you planning to use?* and save.
6. Copy your **Client ID** from the app's Settings page.
7. Paste your Client ID either into:
   - The widget's **Settings & Spotify Setup…** window (accessible from the hover gear icon or system tray), **or**
   - A `.env` file copied from `.env.example`:
     ```bash
     cp .env.example .env
     # set SPOTIFY_CLIENT_ID=your_client_id_here
     ```
8. Click **Connect Spotify** in Settings to open the browser authorization flow.

> **Note on Playback Controls:** Reading currently playing track metadata works on both Free and Premium accounts. Remote playback control endpoints (`play`, `pause`, `next`, `previous`) via Spotify Web API require **Spotify Premium**; on Linux, the local MPRIS adapter can still control the desktop Spotify client directly.

---

## Controls & Shortcuts

| Action | How |
| --- | --- |
| Move widget | Click and drag anywhere inside the heart |
| Play / Pause | Double-click the heart, or click the hover play/pause button |
| Controls bar | Hover over the heart to reveal Prev / Play-Pause / Next / Open Spotify / Lock / Settings / Min / Close |
| Context menu | Right-click the heart or click the system tray icon |
| Summon / Focus widget | Press ``Ctrl+Shift+` `` (``Cmd+Shift+` `` on macOS), or click the system tray icon |
| Toggle Click-Through Lock | Click the cursor icon on the hover bar, toggle in Tray menu, or press `Ctrl+Shift+H` (`Cmd+Shift+H` on macOS) |

---

## OS-Specific Compositing Caveats

### Windows (DWM)
- Windows DWM composites `transparent: true` + `frame: false` + `hasShadow: false` cleanly with full alpha anti-aliasing and crisp outer glow.
- `setIgnoreMouseEvents(true, { forward: true })` reliably forwards `mousemove` events so transparent corners are genuinely click-through while the heart stays interactive.
- On multi-monitor setups with mixed DPI scaling, pointer-based dragging via `screen.getCursorScreenPoint()` avoids jump/drift artifacts that can occur with `-webkit-app-region: drag`.
- The Windows **SMTC** fallback (`src/main/providers/smtc-adapter.js`) queries WinRT via PowerShell as a best-effort fallback without album art thumbnail encoding. Use the Spotify Web API for full album art and smooth crossfades.

### macOS (AppKit / Vibrancy / Shadows)
- `hasShadow: false` and `roundedCorners: false` are set explicitly to avoid macOS adding a rectangular or rounded-square drop shadow behind the transparent bounding box.
- `alwaysOnTop` uses the `'floating'` window level (note: macOS fullscreen Spaces may require `setVisibleOnAllWorkspaces` if you want the heart to follow across virtual desktops).
- Do not enable macOS `vibrancy` on this window — vibrancy fills the full rectangular backing view instead of clipping to the SVG heart mask.
- Electron tray icons are resized to `18×18` on macOS to match the menu bar.

### Linux (X11 vs Wayland)
- **X11 (composited DEs like KDE Plasma, GNOME on Xorg, XFCE with Picom/xcompmgr)**: Transparency works reliably with `--enable-transparent-visuals`. Without an active compositor, transparent windows render with a solid black background.
- **Wayland (GNOME Wayland, KDE Plasma Wayland, Hyprland, Sway)**:
  - Native Wayland transparency depends on compositor + Chromium Ozone support (`npm run start:wayland`). If you see black corners, launch via XWayland using `npm run start:x11`.
  - **Hitbox forwarding caveat:** On several Wayland compositors, Chromium/Electron does not reliably forward `mousemove` events when `setIgnoreMouseEvents(true, { forward: true })` is active. If hovering fails to re-enable mouse input after moving off the heart, use the **system tray menu** or **`Ctrl+Shift+H`** to toggle click-through lock, or run under X11 (`npm run start:x11`).
  - Global shortcuts (`Ctrl+Shift+H`) on Wayland may be restricted by the compositor unless configured via desktop portal/compositor bindings.
- **MPRIS fallback** uses `playerctl` (`execFile`, zero shell interpolation). Ensure `playerctl` is installed (`sudo pacman -S playerctl` on Arch/EndeavourOS, `sudo apt install playerctl` on Debian/Ubuntu).

---

## Project Structure

```
.
├── assets/
│   ├── icon.svg
│   ├── icon.png
│   └── tray-heart.png
├── scripts/
│   ├── check.js                 # Syntax, sandbox preload, IPC, and heart-path contract checks
│   └── generate-icons.py        # Stdlib-only anti-aliased PNG heart icon generator
├── src/
│   ├── main/
│   │   ├── main.js              # Electron lifecycle, window, tray, hotkeys, IPC handlers
│   │   ├── preload.js           # Sandboxed contextBridge API for the heart widget
│   │   ├── settings-preload.js  # Sandboxed contextBridge API for the settings window
│   │   ├── config-store.js      # Atomic JSON persistence & validation
│   │   ├── env-loader.js        # Zero-dependency .env parser
│   │   ├── pkce.js              # PKCE verifier, S256 challenge, CSRF state helpers
│   │   ├── token-store.js       # safeStorage / 0600 JSON token persistence
│   │   ├── playback-poller.js   # Adaptive polling with idle & error/429 backoff
│   │   ├── auth/
│   │   │   ├── callback-server.js
│   │   │   └── spotify-auth.js
│   │   └── providers/
│   │       ├── base-provider.js
│   │       ├── spotify-provider.js
│   │       ├── mpris-adapter.js
│   │       ├── smtc-adapter.js
│   │       └── provider-manager.js
│   ├── shared/
│   │   ├── constants.js
│   │   └── formatters.js
│   └── renderer/
│       ├── index.html
│       ├── styles.css
│       ├── renderer.js
│       ├── settings.html
│       ├── settings.css
│       └── settings.js
├── tests/
│   └── core.test.js             # Node built-in test runner suite
├── .env.example
└── package.json
```

---

## License

[MIT](LICENSE)
