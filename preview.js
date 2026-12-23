import {Trajectory} from './trajectory.js';

const canvas = document.getElementById('preview-world');
const view = new Trajectory(canvas, true);
const status = document.getElementById('preview-status');
const latency = document.getElementById('preview-latency');
const stats = window.__previewStats = {steps: 0, plans: [], latencies: [], errors: [], ready: false, iterations: 0};
const targets = [[80,49], [143,49], [165,110]];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let worker, frame, inView = false, active = false, stage = 0, pending = false;
let phase = 'init', plan, queue = [], nextAt = 0, generation = 0;
const send = (type, data = {}) => worker.postMessage({type, id: generation, ...data});

function fail(message) {
  stats.errors.push(message);
  status.textContent = 'Preview unavailable';
  phase = 'error';
  cancelAnimationFrame(frame);
  worker?.terminate();
  worker = null;
  stats.ready = false;
}

function search() {
  queue = [];
  plan = null;
  phase = 'search';
  nextAt = 0;
  status.textContent = 'Planning';
  view.begin(targets[stage]);
  send('plan', {goal: targets[stage]});
}

function receive({data: d}) {
  if (d.type === 'error') return fail(d.message);
  if (d.type === 'ready') {
    stats.ready = true;
    stats.validation_error = d.max_position_error;
    return;
  }
  if (d.id !== null && d.id !== generation) return;
  if (d.type === 'planning-progress') queue.push(d);
  if (d.type === 'plan') {
    stats.plans.push(d.elapsed_ms);
    if (stats.plans.length > 100) stats.plans.shift();
    plan = d;
  }
  if (d.type !== 'frame') return;
  pending = false;
  if (d.reset) {
    stage = 0;
    view.reset(d.position);
    if (active) search();
    else phase = 'start';
    return;
  }
  stats.steps++;
  stats.latencies.push(d.predictor_ms);
  if (stats.latencies.length > 250) stats.latencies.shift();
  latency.textContent = d.predictor_ms.toFixed(2);
  const valid = d.position.every(x => Number.isFinite(x) && x >= -5 && x <= 229);
  if (valid) view.move(d.position, 180);
  if (!valid || !plan.actions.length) {
    const dist = Math.hypot(...d.position.map((v, i) => v - targets[stage][i]));
    stage++;
    if (!valid) stage = targets.length;
    phase = 'rest';
    nextAt = performance.now() + (stage === targets.length ? 1450 : 400);
    if (stage === targets.length) view.fadeOutAt = nextAt - 320;
    status.textContent = !valid ? 'Resetting' : view.crossing ? 'Path crosses wall' :
      dist <= 6 ? 'Goal reached' : 'Horizon reached';
  }
}

function tick(now) {
  if (!active) return;
  // Pace the display of completed CEM iterations independently of inference.
  if (now >= nextAt && !pending) {
    if (phase === 'start' || (phase === 'rest' && stage < targets.length)) search();
    else if (phase === 'rest') {
      phase = 'reset';
      send('reset');
    } else if (phase === 'search') {
      if (queue.length) {
        const d = queue.shift();
        view.iteration(d);
        stats.iterations++;
        status.textContent = 'Planning · ' + d.iteration + '/' + d.iterations;
        nextAt = now + (reduced.matches ? 0 : 172);
      } else if (plan) {
        view.commit(plan.path);
        phase = 'execute';
        status.textContent = 'Executing';
        nextAt = now + 110;
      }
    } else if (phase === 'execute') {
      pending = true;
      nextAt = now + 195;
      send('step', {action: plan.actions.shift()});
    }
  }
  view.draw(now);
  frame = requestAnimationFrame(tick);
}

function visibility() {
  const show = inView && !document.hidden;
  if (show === active) return;
  active = show;
  if (!active) {
    cancelAnimationFrame(frame);
    return;
  }
  if (!worker) {
    generation++;
    phase = 'init';
    pending = false;
    status.textContent = 'Loading model';
    worker = new Worker('./dynamics-worker.js?v=udv-8f9333a8');
    worker.onmessage = receive;
    worker.onerror = e => fail(e.message);
    send('init', {preview: true});
  }
  frame = requestAnimationFrame(tick);
}
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting && entry.intersectionRatio >= .12;
  visibility();
}, {threshold: [0, .12]}).observe(canvas);
document.addEventListener('visibilitychange', visibility);
window.addEventListener('pagehide', () => {
  active = false;
  cancelAnimationFrame(frame);
  worker?.terminate();
  worker = null;
  stats.ready = false;
});
window.addEventListener('pageshow', visibility);
