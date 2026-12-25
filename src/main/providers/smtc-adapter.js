'use strict';

const { execFile } = require('node:child_process');
const { BasePlaybackProvider, createEmptyPlaybackState } = require('./base-provider');

// Best-effort PowerShell WinRT query for Windows Global System Media Transport Controls (SMTC).
const SMTC_QUERY_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$asyncOp = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); return $t.Result }
$mgr = Await $asyncOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$session = $mgr.GetCurrentSession()
if (-not $session) { Write-Output '{}'; exit 0 }
$propsOp = $session.TryGetMediaPropertiesAsync()
$props = Await $propsOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
$info = $session.GetPlaybackInfo()
$timeline = $session.GetTimelineProperties()
$obj = @{
  sourceApp = $session.SourceAppUserModelId
  title = $props.Title
  artist = $props.Artist
  album = $props.AlbumTitle
  status = [string]$info.PlaybackStatus
  positionMs = [int64]$timeline.Position.TotalMilliseconds
  durationMs = [int64]$timeline.EndTime.TotalMilliseconds
}
Write-Output ($obj | ConvertTo-Json -Compress)
`.trim();

function runPowerShell(args, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ...args],
      { timeout: timeoutMs, windowsHide: true },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(String(stdout || ''));
      }
    );
  });
}

function parseSmtcJson(stdout) {
  const trimmed = String(stdout || '').trim();
  if (!trimmed || trimmed === '{}') {
    return createEmptyPlaybackState({
      source: 'smtc',
      connected: true,
      hasTrack: false,
      statusMessage: 'Nothing playing locally',
    });
  }

  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return createEmptyPlaybackState({
      source: 'smtc',
      connected: false,
      statusMessage: 'Could not parse SMTC output',
      error: true,
    });
  }

  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const artist = typeof data.artist === 'string' ? data.artist.trim() : '';
  const album = typeof data.album === 'string' ? data.album.trim() : '';
  const isPlaying = String(data.status || '').toLowerCase() === 'playing';
  const hasTrack = Boolean(title);

  return createEmptyPlaybackState({
    source: 'smtc',
    connected: true,
    hasTrack,
    isPlaying,
    id: hasTrack ? `${data.sourceApp || 'smtc'}::${title}::${artist}` : null,
    title,
    artist,
    album,
    albumArtUrl: null, // WinRT thumbnail stream extraction requires additional encoding.
    progressMs: Math.max(0, Number(data.positionMs) || 0),
    durationMs: Math.max(0, Number(data.durationMs) || 0),
    updatedAt: Date.now(),
    statusMessage: hasTrack ? null : 'Nothing playing locally',
  });
}

class SmtcProvider extends BasePlaybackProvider {
  constructor({ platform = process.platform, execImpl = runPowerShell } = {}) {
    super('smtc');
    this.platform = platform;
    this.exec = execImpl;
  }

  async isAvailable() {
    return this.platform === 'win32';
  }

  async getPlaybackState() {
    if (this.platform !== 'win32') {
      return createEmptyPlaybackState({
        source: 'smtc',
        connected: false,
        statusMessage: 'SMTC fallback is only available on Windows',
      });
    }
    try {
      const stdout = await this.exec([SMTC_QUERY_SCRIPT], 4000);
      return parseSmtcJson(stdout);
    } catch {
      return createEmptyPlaybackState({
        source: 'smtc',
        connected: false,
        statusMessage: 'Windows SMTC unavailable',
        error: true,
      });
    }
  }

  async _control(action) {
    if (this.platform !== 'win32') {
      return { ok: false, message: 'SMTC controls are only available on Windows.' };
    }
    const methodMap = {
      playPause: 'TryTogglePlayPauseAsync',
      next: 'TrySkipNextAsync',
      previous: 'TrySkipPreviousAsync',
    };
    const method = methodMap[action];
    if (!method) {
      return { ok: false, message: 'Unsupported SMTC control.' };
    }
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$op = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$t = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null, @($op)); $t.Wait()
$session = $t.Result.GetCurrentSession()
if ($session) { $null = $session.${method}() }
`.trim();
    try {
      await this.exec([script], 4000);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err.message || 'SMTC control failed.' };
    }
  }

  async playPause() {
    return this._control('playPause');
  }

  async next() {
    return this._control('next');
  }

  async previous() {
    return this._control('previous');
  }
}

module.exports = {
  SmtcProvider,
  parseSmtcJson,
};
