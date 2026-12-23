// Each MP4 contains both trajectories at equal speed, with scaled planning waits baked in.
const root = document.querySelector('#speed-showcases');
const titles = {tworoom:'TwoRoom', pusht:'PushT', cube:'Cube', reacher:'Reacher'};
const players = [];
function addTask(row) {
  const title = titles[row.task];
  const prefix = 'assets/planning/' + row.task + '-';
  const task = document.createElement('article');
  task.dataset.task = row.task;
  task.className = 'speed-task';
  const seconds = [row.lewmSeconds, row.l2wmSeconds].map(t => t * row.waitScale);
  const labels = seconds.map((_, i) =>
    '<div class="speed-card' + (i ? ' ours' : '') + '"><div class="speed-card-head">' +
    '<span>' + (i ? 'L²WM' : 'LeWM') + '</span></div><div class="timing" aria-hidden="true"><i></i></div></div>'
  ).join('');
  task.innerHTML = '<div class="speed-task-head"><h3>' + title +
    '</h3><div class="shared-goal"><span>Goal</span><img src="' + prefix + 'goal.png" alt="Target state"></div></div>' +
    '<div class="speed-pair">' + labels + '</div>' +
    '<video width="468" height="224" muted loop playsinline preload="auto" disablepictureinpicture aria-label="' +
    title + ' · LeWM and L²WM" src="' + prefix + 'comparison.mp4?v=a100-8"></video>';
  root.append(task);
  const video = task.querySelector('video');
  video.muted = true;
  const bars = task.querySelectorAll('.timing i');
  let frame;
  function update() {
    const time = Math.max(0, video.currentTime - row.leadSeconds);
    bars.forEach((bar,i) => bar.style.transform = 'scaleX(' + Math.min(1,time/seconds[i]) + ')');
    if (!video.paused) frame = requestAnimationFrame(update);
  }
  video.addEventListener('playing', () => { cancelAnimationFrame(frame); update(); });
  video.addEventListener('pause', () => cancelAnimationFrame(frame));
  players.push(video);
}
try {
  const response = await fetch('assets/planning/showcases.json?v=a100-8');
  if (!response.ok) throw Error('Missing timings');
  const rows = await response.json();
  rows.forEach(addTask);
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const video = entry.target.querySelector('video');
      if (entry.intersectionRatio >= 0.45) {
        if (!document.hidden) video.play().catch(() => {});
      } else {
        video.pause();
        if (!entry.isIntersecting) {
          video.currentTime = 0;
          entry.target.querySelectorAll('.timing i').forEach(bar => bar.style.transform = 'scaleX(0)');
        }
      }
    }
  }, {threshold:[0, 0.45]});
  function refresh() {
    observer.disconnect();
    for (const video of players) {
      if (document.hidden) video.pause();
      else observer.observe(video.closest('.speed-task'));
    }
  }
  refresh();
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', refresh);
} catch (error) {
  console.error(error);
  root.textContent = 'Comparison unavailable.';
}