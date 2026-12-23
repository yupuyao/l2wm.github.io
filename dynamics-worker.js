// Browser-only TwoRoom inference. The preview and lab use the same model and search.
'use strict';
importScripts('./static/vendor/ort.wasm.min.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('./static/vendor/', self.location.href).href;

const root = './static/models/';
const session = name => ort.InferenceSession.create(root + name + '.onnx?v=udv-8f9333a8', {
  executionProviders: ['wasm'], graphOptimizationLevel: 'all'
});
const json = async name => {
  const response = await fetch(root + name + '.json?v=udv-8f9333a8');
  if (!response.ok) throw Error('Missing model data · ' + name);
  return response.json();
};
const tensor = (data, dims) => new ort.Tensor('float32',
  data instanceof Float32Array ? data : new Float32Array(data), dims);
const run = (history, action, batch = 1) => fused.run({history, action: tensor(action, [batch, 2])});
let fused, starts, history, encoder, decoder, preview, steps = 0, version = 0;

function reset(id, side = 'left') {
  if (side !== 'left' && side !== 'right') throw Error('Invalid starting room');
  version++;
  steps = 0;
  history = tensor(starts[side].history, [1, 576]);
  postMessage({type: 'frame', id, position: starts[side].position, step: steps, reset: true});
}

async function initialize(message) {
  preview = !!message.preview;
  const [model, cache, initial, fixtures] = await Promise.all([
    session('step'), json('starts'), json('initial'), json('validation')
  ]);
  fused = model;
  starts = cache;
  // Verify the fused model on the original PyTorch trajectory, not the selected start.
  let h = tensor(initial.history, [1, 576]), latent = 0, xy = 0;
  for (const f of fixtures) {
    const r = await run(h, f.action);
    h = r.next_history;
    for (let j = 0; j < 192; j++) latent = Math.max(latent, Math.abs(r.z.data[j] - f.z[j]));
    for (let j = 0; j < 2; j++) xy = Math.max(xy, Math.abs(r.position.data[j] - f.position[j]));
  }
  if (!(latent <= .003 && xy <= .05)) throw Error('Model validation failed');
  postMessage({type: 'ready', max_latent_error: latent, max_position_error: xy});
  reset(null, message.start);
}

function gaussian() {
  const u = Math.max(Number.EPSILON, Math.random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

async function plan({id, goal}) {
  const token = ++version, started = performance.now();
  const [N, K, iterations] = preview ? [64, 8, 8] : [300, 30, 10];
  const H = 5, width = H * 2, origin = history;
  const mean = new Float32Array(width), std = new Float32Array(width).fill(.65);
  const base = new Float32Array(N * 576);
  for (let n = 0; n < N; n++) base.set(origin.data, n * 576);
  const batch = tensor(base, [N, 576]);
  const population = new Float32Array(N * width), action = new Float32Array(N * 2);
  const costs = new Float64Array(N), trace = [];
  let best, bestCost = Infinity, bestPath;
  for (let it = 0; it < iterations; it++) {
    if (token !== version) return;
    for (let n = 0; n < N; n++) {
      for (let j = 0; j < width; j++) {
        population[n * width + j] = n === 0 ? mean[j] : n === 1 && best ? best[j] :
          Math.min(1, Math.max(-1, mean[j] + std[j] * gaussian()));
      }
    }
    // Decode each intermediate prediction in the existing batched rollout.
    // Only the final position enters the objective.
    let h = batch;
    const positions = [];
    for (let t = 0; t < H; t++) {
      for (let n = 0; n < N; n++) {
        const i = n * width + t * 2;
        action[2*n] = population[i];
        action[2*n+1] = population[i+1];
      }
      const r = await run(h, action, N);
      if (token !== version) return;
      h = r.next_history;
      positions.push(r.position.data.slice());
    }
    const xy = positions[H - 1];
    for (let n = 0; n < N; n++) {
      const cost = (xy[2*n] - goal[0]) ** 2 + (xy[2*n+1] - goal[1]) ** 2;
      costs[n] = Number.isFinite(cost) ? cost : Infinity;
    }
    const order = Array.from({length: N}, (_, n) => n).sort((a, b) => costs[a] - costs[b]);
    const winner = order[0];
    if (costs[winner] < bestCost) {
      bestCost = costs[winner];
      best = population.slice(winner * width, (winner + 1) * width);
      bestPath = positions.map(p => [p[2*winner], p[2*winner+1]]);
    }
    if (!best) throw Error('Prediction diverged');
    for (let j = 0; j < width; j++) {
      let sum = 0, variance = 0;
      for (let k = 0; k < K; k++) sum += population[order[k] * width + j];
      mean[j] = sum / K;
      for (let k = 0; k < K; k++) variance += (population[order[k] * width + j] - mean[j]) ** 2;
      std[j] = Math.max(.025, Math.sqrt(variance / K));
    }
    trace.push(bestCost);
    // A stratified sample across the entire cost ranking, without changing the RNG.
    const count = 32, paths = new Float32Array(count * width);
    for (let i = 0; i < count; i++) {
      const n = order[Math.floor((i + .5) * N / count)];
      for (let t = 0; t < H; t++) {
        paths[i * width + t * 2] = positions[t][2*n];
        paths[i * width + t * 2 + 1] = positions[t][2*n+1];
      }
    }
    postMessage({type: 'planning-progress', id, iteration: it + 1, iterations,
      best_distance: Math.sqrt(bestCost), paths, path: bestPath}, [paths.buffer]);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  // Re-evaluate the selected sequence at execution batch size.
  const actions = [], path = [];
  let h = origin;
  for (let t = 0; t < H; t++) {
    if (token !== version) return;
    const a = [best[t*2], best[t*2+1]];
    actions.push(a);
    const r = await run(h, a);
    h = r.next_history;
    path.push(Array.from(r.position.data));
  }
  if (token !== version) return;
  if (!path.every(p => p.every(Number.isFinite))) throw Error('Prediction diverged');
  const end = path[H-1], cost = (end[0] - goal[0]) ** 2 + (end[1] - goal[1]) ** 2;
  postMessage({type: 'plan', id, actions, path, cost, batch_cost: bestCost,
    predicted_endpoint: end, elapsed_ms: performance.now() - started,
    candidates: N, horizon: H, iterations, trace});
}

async function reencode({id, pixels}) {
  const token = ++version;
  if (!encoder) {
    postMessage({type: 'encoder-status', id});
    [encoder, decoder] = await Promise.all([session('encoder'), session('decoder')]);
  }
  if (token !== version) return;
  const t = performance.now(), old = history.data;
  const r = await encoder.run({pixels: tensor(pixels, [1, 3, 224, 224])});
  const xy = Array.from((await decoder.run({z: r.z})).position.data);
  if (token !== version) return;
  if (!xy.every(Number.isFinite) || !r.z.data.every(Number.isFinite)) throw Error('Prediction diverged');
  const h = old.slice();
  h.set(r.z.data, 0);
  history = tensor(h, [1, 576]);
  postMessage({type: 'reencoded', id, step: steps, elapsed_ms: performance.now() - t,
    position: xy, history_preserved: h.subarray(192).every((v, i) => v === old[i+192])});
  postMessage({type: 'frame', id, position: xy, step: steps, reencoded: true});
}

onmessage = async ({data: m}) => {
  try {
    if (m.type === 'init') return await initialize(m);
    if (m.type === 'cancel') { version++; return; }
    if (m.type === 'reset') return reset(m.id, m.start);
    if (m.type === 'plan') return await plan(m);
    if (m.type === 'reencode') return await reencode(m);
    if (m.type === 'step') {
      if (m.action.length !== 2 || !m.action.every(v => Number.isFinite(v) && Math.abs(v) <= 1))
        throw Error('Invalid action');
      const token = version, t0 = performance.now(), r = await run(history, m.action);
      const elapsed = performance.now() - t0;
      if (token !== version) return;
      history = r.next_history;
      postMessage({type: 'frame', id: m.id, position: Array.from(r.position.data),
        step: ++steps, predictor_ms: elapsed, decoder_ms: 0, fused: true});
    }
  } catch (error) {
    postMessage({type: 'error', id: m.id, message: String(error.message || error)});
  }
};
