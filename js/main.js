import { flightAt, stops } from './flight.js';
import { createUI } from './ui.js';

const canvas = document.querySelector('#globe');
let globe, requestedPlace;
let correction = 0;
let cinematic = false;
const cameraKey = 'saint-reginald:2026:cinematic';
try { cinematic = sessionStorage.getItem(cameraKey) === '1'; } catch {}

// A stream can be opened directly as a browser source. Leave the regular
// viewer's preferred camera untouched when this separate mode is in use.
const streamView = () => /^#stream(?:\/|$)/.test(location.hash) || document.body.hasAttribute('data-broadcast');
const selector = document.querySelector('#angle');
const shots = ['chase', 'side', 'front', 'above'];
const preferenceKey = () => cameraKey + (streamView() ? ':stream-angle' : ':angle');
let cutTimer;
function restoreAngle() {
  let angle = document.body.dataset.broadcast || 'chase';
  try { angle = sessionStorage.getItem(preferenceKey()) || angle; } catch {}
  const preset = location.hash.match(/^#stream\/(\w+)$/)?.[1];
  if (preset) angle = preset;
  selector.value = shots.includes(angle) || angle === 'auto' ? angle : 'chase';
}
function applyAngle() {
  clearInterval(cutTimer);
  if (!globe || !cinematic) return;
  if (selector.value !== 'auto') return globe.setCinematic(true, selector.value);
  let index = 0;
  globe.setCinematic(true, shots[index]);
  cutTimer = setInterval(() => {
    index = (index + 1) % shots.length;
    globe.setCinematic(true, shots[index]);
  }, 20000);
}
restoreAngle();
selector.addEventListener('change', () => {
  try { sessionStorage.setItem(preferenceKey(), selector.value); } catch {}
  applyAngle();
  if (streamView()) {
    selector.blur();
    showControls();
  }
});
let idleTimer;
function hideControls() {
  if (streamView() && cinematic && globe && !document.querySelector('dialog[open]')) {
    document.body.dataset.stream = 'true';
  }
}
function showControls() {
  if (!streamView() || !cinematic) return;
  delete document.body.dataset.stream;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(hideControls, 3000);
}
for (const event of ['pointermove', 'pointerdown', 'keydown', 'focusin', 'close']) {
  document.addEventListener(event, showControls, {capture: true, passive: true});
}
window.addEventListener('hashchange', () => {
  restoreAngle();
  setCinematic(streamView());
});

function setCinematic(enabled) {
  cinematic = enabled;
  applyAngle();
  if (!enabled) globe?.setCinematic(false);
  ui.setCinematic(enabled);
  clearTimeout(idleTimer);
  delete document.body.dataset.stream;
  if (streamView()) {
    if (enabled) hideControls();
    return;
  }
  try {
    if (enabled) sessionStorage.setItem(cameraKey, '1');
    else sessionStorage.removeItem(cameraKey);
  } catch {}
}

const ui = createUI({
  stops, setCinematic,
  focus(lat, lon) {
    if (cinematic) setCinematic(false);
    if (globe) globe.focus(lat, lon);
    else requestedPlace = {lat, lon};
  },
  follow() { globe?.follow(); },
  toggleFollow() { globe?.toggleFollow(); },
  resetNorth() { globe?.resetNorth(); },
  zoom(factor) { globe?.zoom(factor); }
});

// Hosting stays entirely static. Use the same-origin HTTP clock for devices
// with large clock skew, falling back to device time if the host omits Date.
let checking = false;
async function checkClock() {
  if (checking || document.hidden || location.protocol === 'file:') return;
  checking = true;
  const control = new AbortController();
  const timeout = setTimeout(() => control.abort(), 5000);
  try {
    const start = Date.now();
    const response = await fetch(new URL('../index.html', import.meta.url), {
      method: 'HEAD', cache: 'no-store', signal: control.signal
    });
    const end = Date.now();
    const stamp = Date.parse(response.headers.get('Date'));
    const age = Number(response.headers.get('Age') || 0);
    if (!response.ok || !Number.isFinite(stamp) || !Number.isFinite(age) ||
        age < 0 || age > 1 || end - start > 3000) return;
    const delta = stamp + 500 + age * 1000 - (start + end) / 2;
    correction = Math.abs(delta) > 1500 ? delta : 0;
  } catch {
    // A late or offline client can still compute its position locally.
  } finally {
    clearTimeout(timeout);
    checking = false;
  }
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lastSample = -Infinity;
let inMotion = false;
function tick() {
  if (document.hidden) return;
  const now = Date.now() + correction;
  const state = flightAt(now);
  lastSample = now;
  inMotion = state.phase === 'flight' && !state.current;
  ui.update(state);
  globe?.update(state);
}
// On fast legs a 100 ms sample interval produces visible jumps over the
// ground at close zoom. Keep the map in step with foreground frames. The
// clock and counters still update once per second, even during a long stream.
function sampleFlight() {
  requestAnimationFrame(sampleFlight);
  const interval = inMotion && globe && !reducedMotion.matches ? 15 : 100;
  const now = Date.now() + correction;
  if (Math.abs(now - lastSample) >= interval ||
      Math.floor(now / 1000) !== Math.floor(lastSample / 1000)) tick();
}
function globeError(error) {
  console.error('Tracker globe:', error);
  if (cinematic) setCinematic(false);
  ui.setError('The 3D globe needs WebGL 2 and all its files. Check your connection or graphics settings. Flight times are still available.');
}
async function start() {
  tick();
  checkClock();
  requestAnimationFrame(sampleFlight);
  setInterval(checkClock, 5 * 60_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      tick();
      checkClock();
    }
  });
  try {
    const { createGlobe } = await import('./globe.js');
    globe = await createGlobe(canvas, {
      onFollowChange: ui.setFollowing,
      onBearingChange: ui.setBearing,
      onError: globeError
    });
    tick();
    if ((cinematic || streamView()) && !requestedPlace) setCinematic(true);
    if (requestedPlace) globe.focus(requestedPlace.lat, requestedPlace.lon);
    ui.setReady();
  } catch (error) {
    globeError(error);
  }
}
start();
