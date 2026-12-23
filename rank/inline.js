// Keep the opening basis change for the moment the film comes into view.
const film = document.querySelector('#low-rank video');
const portrait = matchMedia(film.querySelector('source[media]').media);
let usingPortrait = portrait.matches;
let visible = false;

function syncPlayback() {
  if (!visible || document.hidden) {
    film.pause();
    return;
  }
  if (usingPortrait !== portrait.matches) {
    usingPortrait = portrait.matches;
    film.load();
  }
  film.play().catch(error => {
    // Leave the first frame visible if the browser blocks muted autoplay.
    if (error.name !== 'NotAllowedError' && error.name !== 'AbortError') console.error(error);
  });
}

new IntersectionObserver(([entry]) => {
  visible = entry.intersectionRatio >= 0.5;
  syncPlayback();
}, {threshold: 0.5}).observe(film);

document.addEventListener('visibilitychange', syncPlayback);
portrait.addEventListener('change', syncPlayback);
