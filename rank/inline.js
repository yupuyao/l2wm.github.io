// Start each film when the viewer reaches it, preserving its position on scroll.
function observeFilm(film) {
  const query = film.querySelector('source[media]')?.media;
  const portrait = query ? matchMedia(query) : null;
  let usingPortrait = portrait?.matches;
  let visible = false;
  let waitForPlay = false;

  if (film.controls) {
    waitForPlay = matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;
    film.addEventListener('play', () => { waitForPlay = false; });
    film.addEventListener('pause', () => {
      // Keep an explicit pause in effect across scrolls and tab switches.
      if (visible && !document.hidden) waitForPlay = true;
    });
  }

  function syncPlayback() {
    if (!visible || document.hidden) {
      if (!film.paused) film.pause();
      return;
    }
    if (waitForPlay) return;
    if (usingPortrait !== portrait?.matches) {
      usingPortrait = portrait.matches;
      film.load();
    }
    film.play().catch(error => {
      if (error.name !== 'NotAllowedError' && error.name !== 'AbortError') console.error(error);
    });
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= 0.5;
    syncPlayback();
  }, {threshold: 0.5}).observe(film);
  document.addEventListener('visibilitychange', syncPlayback);
  portrait?.addEventListener('change', syncPlayback);
}

document.querySelectorAll('#overview, #low-rank video').forEach(observeFilm);
