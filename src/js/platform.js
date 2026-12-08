// Where the page is running: as a Claude artifact (saves to the viewer's private store, saves files through the
// downloads capability) or as an ordinary web page (saves in the browser, can download, print and work offline).

const api = () => (typeof window !== 'undefined' && window.claude && typeof window.claude.use === 'function' ? window.claude : null);

export const inArtifact = !!api();

const memo = new Map();
export function use(name) {
  const c = api();
  if (!c) return Promise.resolve(null);
  if (!memo.has(name)) memo.set(name, Promise.resolve().then(() => c.use(name)).catch(() => null));
  return memo.get(name);
}

// Resolved once, after the first render, so a click can call save() without waiting.
let downloads = null;
let downloadsKnown = !inArtifact;
export function prepareDownloads() {
  if (!inArtifact) return Promise.resolve(true);
  return use('downloads').then(d => { downloads = d; downloadsKnown = true; return !!d; });
}

export const canSaveFiles = () => (inArtifact ? !!downloads : true);
export const downloadsResolved = () => downloadsKnown;

// ChordPro files keep their own extension on the open web; the artifact frame only saves common types.
export const chordproExt = inArtifact ? '.chordpro.txt' : '.cho';
export const canPrint = !inArtifact;

export async function saveFile(filename, data, mime = 'text/plain;charset=utf-8') {
  if (inArtifact) {
    if (!downloads) throw { code: 'unavailable', message: 'Saving files is not available here.' };
    return downloads.save({ filename, data });
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return { status: 'saved' };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// Keep the screen on while a set is being played, where the browser allows it.
let wakeLock = null;
export async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      const l = wakeLock;
      wakeLock = null;
      await l.release();
    }
  } catch { wakeLock = null; }
}

export async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

export const fullscreenSupported = () => !!(document.documentElement.requestFullscreen && document.fullscreenEnabled !== false);

export function registerServiceWorker() {
  if (inArtifact || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is a bonus */ });
  });
}
