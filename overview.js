const film = document.querySelector('#overview');
const bar = document.querySelector('.film-controls');
const toggle = bar.querySelector('.play-toggle');
const seek = bar.querySelector('input');
const expand = bar.querySelector('.expand');

function togglePlayback() {
  if (film.paused) film.play().catch(updateButton);
  else film.pause();
}

function updateButton() {
  toggle.classList.toggle('playing', !film.paused);
  toggle.setAttribute('aria-label', film.paused ? 'Play' : 'Pause');
}

function updatePosition() {
  if (!Number.isFinite(film.duration)) return;
  seek.disabled = false;
  seek.max = film.duration;
  seek.value = film.currentTime;
  seek.setAttribute('aria-valuetext', Math.floor(film.currentTime) + ' of ' + Math.round(film.duration) + ' seconds');
  seek.style.setProperty('--progress', (100 * film.currentTime / film.duration) + '%');
}

toggle.addEventListener('click', togglePlayback);
film.addEventListener('click', () => {
  if (!film.controls) togglePlayback();
});
film.addEventListener('play', updateButton);
film.addEventListener('pause', updateButton);
film.addEventListener('loadedmetadata', updatePosition);
film.addEventListener('timeupdate', updatePosition);
seek.addEventListener('input', () => {
  film.currentTime = Number(seek.value);
  updatePosition();
});

// Keep an in-window option for browsers that deny native full screen.
const player = film.parentElement;
function fillWindow(active) {
  player.classList.toggle('expanded', active);
  expand.setAttribute('aria-label', active ? 'Exit full screen' : 'Full screen');
}
expand.addEventListener('click', async () => {
  if (player.classList.contains('expanded')) return fillWindow(false);
  try {
    if (document.fullscreenEnabled) return await film.requestFullscreen();
    if (film.webkitEnterFullscreen) return film.webkitEnterFullscreen();
  } catch {
    fillWindow(true);
    return;
  }
  fillWindow(true);
});
document.addEventListener('fullscreenchange', () => {
  film.controls = document.fullscreenElement === film;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && player.classList.contains('expanded')) fillWindow(false);
});

updateButton();
updatePosition();
bar.hidden = false;
film.controls = false;
