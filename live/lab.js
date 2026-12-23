import {Trajectory} from '../trajectory.js';

const $ = id => document.getElementById(id);
const canvas = $('world'), joystick = $('joystick'), view = new Trajectory(canvas);
const stats = window.__demoStats = {
  inference: [], plans: [], errors: [], reencodes: [], iterations: 0, renders: 0
};
const worker = new Worker('../dynamics-worker.js?v=udv-8f9333a8');
const room = new Image();
room.src = '../static/room.png';
const keys = new Set(), latencies = [];
let baseImage, radius, ready = false, paused = false, selectedStart = 'left';
let pointer = null, stick = [0,0], lastStep = -Infinity, lastPaint = -Infinity;
let sequence = 0, pending = null, planning = null, actions = [], sinceRefresh = 0;
let result = '', diverged = false, solves = 0, stalls = 0, bestDistance = Infinity;
const distance = () => view.target ? Math.hypot(...view.current.map((x,i) => x-view.target[i])) : Infinity;
const navigating = () => view.target && !result;
const record = (list, item) => { list.push(item); if (list.length > 512) list.shift(); };
const actionKeys = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','a','s','d'];
const keycaps = document.querySelectorAll('.keyboard-hint kbd');
const ticks = [];
for (let i = 0; i < 64; i++) {
  if (i % 16 === 0) continue;
  const a = i * Math.PI / 32, x = Math.cos(a), y = Math.sin(a);
  const inner = i % 4 === 0 ? 87 : 92;
  ticks.push('M' + x*inner + ' ' + y*inner + 'L' + x*98 + ' ' + y*98);
}
$('ticks').setAttribute('d', ticks.join(''));

function status() {
  const busy = pending?.type === 'reencode';
  const label = diverged ? 'Prediction diverged' : !ready ? 'Loading' : paused ? 'Paused' :
    pending?.type === 'reset' ? 'Resetting' : busy ? (pending.loading ? 'Loading encoder' : 'Re-encoding') :
    planning ? 'Planning' + (planning.progress || '') : result || (navigating() ? 'Executing' : 'Manual');
  if ($('nav-status').textContent !== label) $('nav-status').textContent = label;
  $('goal-distance').textContent = view.target && !diverged ? distance().toFixed(1) + ' px to goal' : '';
  $('cancel-goal').disabled = !view.target || diverged;
  $('cancel-goal').textContent = result ? 'Clear' : 'Cancel';
  $('pause').querySelector('span').textContent = paused ? 'Resume' : 'Pause';
  $('pause').setAttribute('aria-pressed', String(paused));
  $('pause').disabled = diverged || !ready;
  document.body.classList.toggle('is-planning', !!planning);
}

function request(type, payload = {}, transfer = []) {
  const id = ++sequence;
  pending = {id, start: performance.now(), type};
  worker.postMessage({type, id, ...payload}, transfer);
}
function clearGoal() {
  if (planning) worker.postMessage({type: 'cancel'});
  planning = null;
  result = '';
  actions = [];
  view.target = null;
  view.crossing = null;
  $('nav-status').title = '';
  view.clearPlan();
  status();
}
function finish(label) {
  actions = [];
  view.future = [];
  view.changed = true;
  result = view.crossing ? 'Path crosses wall' : label;
  $('nav-status').title = view.crossing ? 'A decoded path segment intersects the partition.' : '';
  status();
}
function fail(message) {
  record(stats.errors, message);
  ready = false;
  release();
  $('connection').classList.add('offline');
  $('connection').textContent = 'Unavailable';
  $('nav-status').textContent = 'Stopped';
  $('stage-note').hidden = false;
  $('stage-note').textContent = message;
}
function diverge() {
  clearGoal();
  release();
  diverged = true;
  $('stage-note').textContent = 'Reset to return to the starting position.';
  $('stage-note').hidden = false;
  status();
}
function setPause(value) {
  if (!ready || diverged) return;
  paused = value;
  release();
  status();
}
function reset(side = selectedStart) {
  if (!ready) return;
  selectedStart = side;
  for (const name of ['left','right']) $('start-'+name).setAttribute('aria-pressed', String(side === name));
  clearGoal();
  release();
  paused = diverged = false;
  sinceRefresh = 0;
  lastStep = -Infinity;
  $('stage-note').hidden = true;
  for (const id of ['plan-ms','encoder-ms','dynamics-ms','roundtrip-ms']) $(id).textContent = '—';
  latencies.length = 0;
  drawChart();
  request('reset', {start: side});
  status();
}
function search() {
  if (distance() <= 6) return finish('Goal reached');
  if (solves >= 30) return finish('Planning limit');
  solves++;
  view.begin(view.target);
  planning = {id: ++sequence};
  worker.postMessage({type:'plan', id:planning.id, goal:view.target});
  status();
}
canvas.addEventListener('click', e => {
  if (!ready || diverged || pending?.type === 'reset') return;
  clearGoal();
  release();
  paused = false;
  const b = canvas.getBoundingClientRect();
  view.begin([(e.clientX-b.left)*224/b.width, (e.clientY-b.top)*224/b.height]);
  sinceRefresh = solves = stalls = 0;
  bestDistance = distance();
  $('plan-ms').textContent = '—';
  if (!pending) search();
  else status();
});

// Offscreen input for the original encoder: preserve the training background,
// exact normalized Gaussian peak and the uint8 flooring of the previous lab.
function observation([cx,cy]) {
  const n = 224*224, alpha = new Float64Array(n);
  let peak = 0;
  for (let y=0; y<224; y++) for (let x=0; x<224; x++) {
    const i = y*224+x;
    alpha[i] = Math.exp(-((x-cx)**2 + (y-cy)**2) / (2*radius*radius));
    peak = Math.max(peak, alpha[i]);
  }
  const pixels = new Float32Array(3*n);
  for (let i=0; i<n; i++) {
    const a = alpha[i]/peak;
    for (let c=0; c<3; c++)
      pixels[c*n+i] = Math.floor(baseImage[4*i+c]*(1-a) + (c===0 ? 255 : 0)*a)/255;
  }
  return pixels;
}
function refresh() {
  actions = [];
  sinceRefresh = 0;
  view.clearPlan();
  const pixels = observation(view.current);
  request('reencode', {pixels}, [pixels.buffer]);
  status();
}
function drawChart() {
  const c = $('latency'), g = c.getContext('2d');
  g.clearRect(0,0,c.width,c.height);
  if (!latencies.length) return;
  if (!c.clientWidth) return;
  const top = Math.max(1, ...latencies)*1.1;
  let x, y;
  g.beginPath();
  latencies.forEach((v,i) => {
    x = 9 + i/Math.max(1,latencies.length-1)*(c.width-18);
    y = c.height - 9 - v/top*(c.height-18);
    if (i) g.lineTo(x,y);
    else g.moveTo(x,y);
  });
  g.strokeStyle = g.fillStyle = '#154ad9';
  g.lineWidth = 3;
  g.lineCap = g.lineJoin = 'round';
  g.stroke();
  g.beginPath();
  g.arc(x,y,7,0,Math.PI*2);
  g.fill();
}
function handleFrame(d) {
  const sent = pending;
  if (d.id !== null && sent?.id !== d.id) return;
  pending = null;
  if (!d.position.every(Number.isFinite)) return diverge();
  $('step-label').textContent = 'Step ' + d.step;
  if (d.reset) {
    view.reset(d.position);
    status();
    return;
  }
  view.move(d.position);
  if (!d.reencoded) {
    sinceRefresh++;
    $('dynamics-ms').textContent = d.predictor_ms.toFixed(2) + ' ms';
    latencies.push(d.predictor_ms);
    if (latencies.length > 60) latencies.shift();
    drawChart();
    record(stats.inference, {predictor_ms:d.predictor_ms, step:d.step, position:d.position, at:performance.now()});
  }
  if (sent) $('roundtrip-ms').textContent = (performance.now()-sent.start).toFixed(1) + ' ms';
  if (d.position.some(v => v < -5 || v > 229)) return diverge();
  if (navigating()) {
    const dd = distance();
    if (dd <= 6) return finish('Goal reached');
    if (solves && !actions.length && !d.reencoded) {
      if (!$('replanning').checked) return finish('Horizon reached');
      if (dd < bestDistance - 1) { bestDistance = dd; stalls = 0; }
      else if (++stalls >= 6) return finish('No progress');
    }
  }
  status();
}
worker.onmessage = ({data: d}) => {
  switch (d.type) {
    case 'ready':
      ready = true;
      stats.validation = d;
      document.body.classList.add('is-ready');
      $('connection').textContent = 'Model ready';
      status();
      break;
    case 'planning-progress':
      if (d.id !== planning?.id) return;
      stats.iterations++;
      view.iteration(d);
      planning.progress = ' · ' + d.iteration + '/' + d.iterations;
      status();
      break;
    case 'plan':
      if (d.id !== planning?.id) return;
      planning = null;
      sinceRefresh = 0;
      actions = d.actions.slice();
      view.commit(d.path);
      record(stats.plans, d);
      $('plan-ms').textContent = d.elapsed_ms.toFixed(0) + ' ms';
      status();
      break;
    case 'encoder-status':
      if (d.id === pending?.id) { pending.loading = true; status(); }
      break;
    case 'reencoded':
      if (d.id !== pending?.id) return;
      record(stats.reencodes, d);
      $('encoder-ms').textContent = d.elapsed_ms.toFixed(1) + ' ms';
      break;
    case 'frame':
      handleFrame(d);
      break;
    case 'error':
      if (d.id != null && d.id !== pending?.id && d.id !== planning?.id) return;
      pending = null;
      if (d.message === 'Prediction diverged') diverge();
      else fail(d.message);
  }
};
worker.onerror = e => fail(e.message);

function direction() {
  if (!keys.size) return stick;
  const x = Number(keys.has('d') || keys.has('ArrowRight')) - Number(keys.has('a') || keys.has('ArrowLeft'));
  const y = Number(keys.has('s') || keys.has('ArrowDown')) - Number(keys.has('w') || keys.has('ArrowUp'));
  const n = Math.max(1, Math.hypot(x,y));
  return [x/n, y/n];
}
function updateKnob() {
  const [x,y] = direction();
  const r = joystick.clientWidth * .27;
  $('knob').style.transform = 'translate(' + (x*r) + 'px,' + (y*r) + 'px)';
  const length = Math.hypot(x,y);
  joystick.classList.toggle('steering', length > 0);
  $('bearing').setAttribute('opacity', String(Math.sqrt(length)));
  $('bearing').setAttribute('transform', 'rotate(' + Math.atan2(y,x)*180/Math.PI + ')');
  $('vector').setAttribute('transform', 'scale(' + length + ' 1)');
  const active = [y < 0, x < 0, y > 0, x > 0];
  keycaps.forEach((cap, i) => cap.classList.toggle('held', !!keys.size && active[i]));
}
function release() {
  keys.clear();
  stick = [0,0];
  pointer = null;
  updateKnob();
}
function point(e) {
  const b = joystick.getBoundingClientRect();
  const x = (e.clientX-b.left-b.width/2)/(b.width*.30), y = (e.clientY-b.top-b.height/2)/(b.height*.30);
  const n = Math.max(1,Math.hypot(x,y));
  stick = [x/n,y/n];
  updateKnob();
}
joystick.addEventListener('pointerdown', e => {
  if (!ready || paused || diverged || pointer !== null) return;
  clearGoal();
  pointer = e.pointerId;
  joystick.setPointerCapture(pointer);
  point(e);
  lastStep = -Infinity;
});
joystick.addEventListener('pointermove', e => { if (e.pointerId === pointer) point(e); });
for (const n of ['pointerup','pointercancel','lostpointercapture'])
  joystick.addEventListener(n, e => { if (e.pointerId === pointer) release(); });
const key = e => e.key.length === 1 ? e.key.toLowerCase() : e.key;
window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.altKey || e.metaKey || !ready) return;
  const k = key(e);
  if (k === 'Escape') { clearGoal(); return; }
  if (k === 'r') { if (!e.repeat) reset(); return; }
  if (k === ' ' && !e.target.matches('button,input,select,a')) {
    e.preventDefault();
    if (!e.repeat) setPause(!paused);
    return;
  }
  if (!actionKeys.includes(k) || (k.startsWith('Arrow') && e.target.matches('input,select'))) return;
  e.preventDefault();
  if (paused || diverged || e.repeat) return;
  if (!keys.size) lastStep = -Infinity;
  clearGoal();
  keys.add(k);
  updateKnob();
});
window.addEventListener('keyup', e => { if (keys.delete(key(e))) updateKnob(); });
window.addEventListener('blur', release);
window.addEventListener('resize', () => { updateKnob(); drawChart(); });
window.addEventListener('pagehide', e => { release(); if (!e.persisted) worker.terminate(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
$('reset').onclick = () => reset();
$('pause').onclick = () => setPause(!paused);
$('cancel-goal').onclick = clearGoal;
for (const side of ['left','right']) $('start-'+side).onclick = () => reset(side);
$('strength').oninput = ({target}) => {
  $('strength-value').textContent = Number(target.value).toFixed(2);
  target.style.setProperty('--amount', (target.value - target.min)/(target.max - target.min)*100 + '%');
};
$('replanning').onchange = () => {
  sinceRefresh = 0;
  $('replan-every').disabled = !$('replanning').checked;
  if (!$('replanning').checked && navigating() && solves && !planning && !actions.length && !pending)
    finish('Horizon reached');
};
for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', e => { if (e.detail) button.blur(); });
}

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (now-lastPaint >= 1000/60-.6) {
    view.draw(now, $('trail').checked);
    stats.renders++;
    lastPaint = now;
  }
  if (!ready || pending || planning || paused || diverged || result) return;
  if ($('replanning').checked && sinceRefresh >= Number($('replan-every').value)) return refresh();
  if (navigating() && !actions.length) {
    if (solves && !$('replanning').checked) return finish('Horizon reached');
    return search();
  }
  if (now-lastStep < 100) return;
  const a = actions.length ? actions.shift() : direction().map(v => v*Number($('strength').value));
  if (!navigating() && Math.hypot(...a) < .001) return;
  lastStep = now;
  request('step', {action:a});
}
requestAnimationFrame(frame);
status();
try {
  const [metadata] = await Promise.all([fetch('../static/metadata.json?v=udv-8f9333a8').then(r => r.json()),room.decode()]);
  radius = metadata.agent_radius;
  const c = document.createElement('canvas');
  c.width = c.height = 224;
  const g = c.getContext('2d');
  g.drawImage(room,0,0,224,224);
  baseImage = g.getImageData(0,0,224,224).data;
  worker.postMessage({type:'init', start:selectedStart});
} catch (e) { fail(e.message); }
