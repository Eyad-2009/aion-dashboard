// AION — Local Windows media reader (System Media Transport Controls).
// Only loaded by server.js on Windows. Never imported by router.js/db.js (keeps Vercel bundle Web-Standard).
const { execFile } = require('node:child_process');

const PS_HEAD = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $t) { $m = $asTask.MakeGenericMethod($t); $n = $m.Invoke($null, @($op)); $n.Wait(4000) | Out-Null; $n.Result }
$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$mgr = Await ($mgrType::RequestAsync()) ($mgrType)
$session = $null
foreach ($s in $mgr.GetSessions()) { if ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { $session = $s; break } }
if ($null -eq $session) { $session = $mgr.GetCurrentSession() }
`;

const PS_READ = PS_HEAD + `
if ($null -eq $session) { '{}'; exit 0 }
$props = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
$info = $session.GetPlaybackInfo()
$tl = $session.GetTimelineProperties()
[pscustomobject]@{
  app = $session.SourceAppUserModelId
  title = $props.Title
  artist = $props.Artist
  album = $props.AlbumTitle
  status = [string]$info.PlaybackStatus
  position_sec = [math]::Round($tl.Position.TotalSeconds)
  duration_sec = [math]::Round($tl.EndTime.TotalSeconds)
} | ConvertTo-Json -Compress
`;

const ACTIONS = { play_pause: 'TryTogglePlayPauseAsync', next: 'TrySkipNextAsync', prev: 'TrySkipPreviousAsync' };

function runPs(script) {
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc],
      { timeout: 9000, windowsHide: true, maxBuffer: 1024 * 256 },
      (e, stdout) => (e ? reject(e) : resolve(String(stdout).trim())));
  });
}

function sourceName(app) {
  const a = String(app || '').toLowerCase();
  if (/applemusic|itunes|apple/.test(a)) return 'Apple Music';
  if (/spotify/.test(a)) return 'Spotify';
  if (/chrome|msedge|firefox|brave|opera/.test(a)) return 'Browser Media';
  return 'Device Media';
}

let cache = { at: 0, value: null };
let inFlight = null;
const TTL_MS = 3000;

async function get() {
  if (Date.now() - cache.at < TTL_MS) return cache.value;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const out = await runPs(PS_READ);
      const j = out ? JSON.parse(out) : {};
      const title = String(j?.title || '').trim();
      const value = (title && title.toLowerCase() !== 'not playing') ? {
        title, artist: String(j.artist || ''), album: String(j.album || ''),
        is_playing: j.status === 'Playing',
        duration_sec: Number(j.duration_sec) || 0, position_sec: Number(j.position_sec) || 0,
        source: sourceName(j.app)
      } : null;
      cache = { at: Date.now(), value };
      return value;
    } catch {
      cache = { at: Date.now(), value: null };
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

async function control(action) {
  const method = ACTIONS[action];
  if (!method) throw Object.assign(new Error('action must be play_pause|next|prev'), { status: 400 });
  await runPs(PS_HEAD + `
if ($null -ne $session) { $null = Await ($session.${method}()) ([bool]) }
`);
  cache = { at: 0, value: null };
  return true;
}

module.exports = { get, control };
