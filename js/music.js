const album = document.querySelector('#album');
const toggle = document.querySelector('#music');
const volume = document.querySelector('#volume');
const error = document.querySelector('#music-error');

function applyVolume() {
  album.volume = volume.valueAsNumber / 100;
}
function update() {
  const playing = !album.paused && !album.error;
  toggle.setAttribute('aria-pressed', String(playing));
  toggle.title = playing ? 'Pause Christmas music' : 'Play Christmas music';
}
function failed() {
  update();
  error.hidden = false;
  setTimeout(() => { error.hidden = true; }, 5000);
}
applyVolume();
// Some mobile browsers reserve volume control for the device.
if (Math.abs(album.volume - 0.45) > 0.01) volume.parentElement.hidden = true;
volume.addEventListener('input', applyVolume);
album.addEventListener('play', update);
album.addEventListener('pause', update);
toggle.addEventListener('click', async () => {
  error.hidden = true;
  if (album.error) album.load();
  if (!album.paused) return album.pause();
  try {
    await album.play();
  } catch (reason) {
    if (reason.name !== 'AbortError') failed();
  }
});
album.addEventListener('error', failed);
toggle.hidden = false;
