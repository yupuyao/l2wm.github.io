// Display only. The encoder always receives the original TwoRoom observation.
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = value => Math.min(1, Math.max(0, value));
const smooth = t => t*t*(3 - 2*t);
const blue = '#133aa7', amber = '#df5b26';
// A geometric check on the plotted segment. No collision response or simulator.
export function wallCrossing(a, b) {
  if ((a[0]-112)*(b[0]-112) >= 0) return null;
  const t = (112-a[0])/(b[0]-a[0]);
  const y = a[1] + (b[1]-a[1])*t;
  return (y >= 12 && y < 35) || (y >= 64 && y <= 212) ? [112,y] : null;
}
const dot = (g, [x,y], r, fill, stroke, w = .65) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI*2);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = w; g.stroke(); }
};
const room = new Image();
room.src = new URL('./static/room.png', import.meta.url).href;

// Cache a transparent red Gaussian at the display resolution. The original
// TwoRoom observation uses a standard deviation of 7 pixels on a 224px grid.
function gaussianSprite(scale) {
  const sprite = document.createElement('canvas');
  const sigma = 7, extent = 4 * sigma;
  sprite.width = sprite.height = 2 * extent * scale;
  const g = sprite.getContext('2d');
  g.scale(scale, scale);
  const red = g.createRadialGradient(extent, extent, 0, extent, extent, extent);
  for (let i = 0; i <= 64; i++) {
    const r = i / 64;
    red.addColorStop(r, 'rgba(255,0,0,' + Math.exp(-.5 * (extent*r/sigma)**2) + ')');
  }
  g.fillStyle = red;
  g.fillRect(0, 0, extent*2, extent*2);
  return sprite;
}

// Each buffer contains paths sampled at uniformly spaced cost ranks, best first.
// Only reveal and opacity are animated. Every vertex is a decoded state.
function drawPopulation(g, batch, now) {
  const {points, origin, stride, born, retired, attack, decay} = batch;
  const enter = clamp((now-born)/attack);
  const leave = clamp((now-retired)/decay);
  const strength = (1-smooth(leave))*Math.min(1, enter*3);
  if (!strength) return;
  const count = points.length/stride;
  const horizon = stride/2;
  g.strokeStyle = '#255dde';
  g.fillStyle = '#255dde';
  for (let i=count-1; i>=0; i--) {
    const quality = (1-i/count)**2;
    const offset = i*stride;
    const steps = horizon * (1 - (1-enter)**2);
    const complete = Math.floor(steps);
    g.lineWidth = .36 + quality*.29;
    g.globalAlpha = strength*(.09 + quality*.29);
    g.beginPath();
    g.moveTo(...origin);
    let x = origin[0], y = origin[1];
    for (let j=0; j<complete; j++) {
      x = points[offset+2*j];
      y = points[offset+2*j+1];
      g.lineTo(x,y);
    }
    if (complete < horizon) {
      const at = offset + 2*complete, t = steps-complete;
      g.lineTo(x + t*(points[at]-x), y + t*(points[at+1]-y));
    }
    g.stroke();
    if (complete === horizon && Number.isFinite(x) && Number.isFinite(y)) {
      g.beginPath();
      g.arc(x, y, .5 + quality*.4, 0, Math.PI*2);
      g.fill();
    }
  }
}

export class Trajectory {
  constructor(canvas, preview = false) {
    this.ctx = canvas.getContext('2d');
    this.scale = canvas.width / 224;
    this.agent = gaussianSprite(this.scale);
    if (!room.complete) room.addEventListener('load', () => {
      this.changed = true;
      this.draw(performance.now(), this.trail);
    }, {once: true});
    this.preview = preview;
    this.reset([60, 112]);
  }
  reset(p) {
    this.current = this.from = this.shown = p;
    this.past = [p];
    this.target = null;
    this.startTime = -Infinity;
    this.duration = 1;
    this.fadeOutAt = Infinity;
    this.crossing = null;
    this.clearPlan();
    this.draw();
  }
  clearPlan() {
    this.future = [];
    this.clouds = [];
    this.changed = true;
  }
  begin(target) {
    this.target = target;
    this.clearPlan();
  }
  iteration(d) {
    const now = performance.now();
    const last = this.clouds.at(-1);
    if (last) last.retired = now;
    this.clouds.push({
      points:d.paths, origin:this.current, stride:2*d.path.length,
      born:now, retired:Infinity, attack:this.preview ? 146 : 62,
      decay:this.preview ? 285 : 172
    });
    this.future = d.path;
    this.changed = true;
  }
  commit(path) {
    this.future = path.slice();
    const last = this.clouds.at(-1);
    if (last) {
      last.retired = performance.now();
      last.decay = this.preview ? 810 : 540;
    }
    this.changed = true;
  }
  move(p, ms = 100) {
    this.crossing ||= wallCrossing(this.current, p);
    this.from = this.shown;
    this.current = p;
    this.startTime = performance.now();
    this.duration = reduce.matches ? 1 : ms;
    this.past.push(p);
    if (this.past.length > 1500) this.past.shift();
    this.future.shift();
    this.changed = true;
  }
  draw(now = performance.now(), trail = true) {
    const mix = clamp((now - this.startTime) / this.duration);
    const fading = !reduce.matches && now > this.fadeOutAt;
    if (!this.changed && !fading && mix === 1 && trail === this.trail) return;
    this.changed = mix < 1;
    this.trail = trail;
    const g = this.ctx, s = this.scale;
    const t = smooth(mix);
    const shown = this.shown = this.current.map((v, i) => this.from[i] + (v-this.from[i])*t);
    g.setTransform(s, 0, 0, s, 0, 0);
    g.clearRect(0, 0, 224, 224);
    if (room.naturalWidth) {
      g.imageSmoothingEnabled = false;
      g.drawImage(room, 0, 0, 224, 224);
      g.imageSmoothingEnabled = true;
    }
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (this.clouds.length) {
      g.save();
      g.beginPath(); g.rect(12, 12, 200, 200); g.clip();
      this.clouds = this.clouds.filter(c => now < c.retired + c.decay);
      if (!reduce.matches) for (const c of this.clouds) {
        drawPopulation(g,c,now);
        if (now < c.born + c.attack || c.retired !== Infinity) this.changed = true;
      }
      g.restore();
    }
    g.save();
    if (fading) g.globalAlpha = 1 - smooth(clamp((now-this.fadeOutAt)/320));
    if (trail && this.past.length > 1) {
      g.beginPath();
      g.moveTo(...this.past[0]);
      for (let i = 1; i < this.past.length-1; i++) g.lineTo(...this.past[i]);
      g.lineTo(...shown);
      g.lineWidth = 1.2;
      g.strokeStyle = blue;
      g.stroke();
      dot(g, this.past[0], 1.65, '#fff', blue);
      if (this.crossing && mix === 1) {
        const [x,y] = this.crossing;
        dot(g, [x,y], 3.3, '#fff');
        g.strokeStyle = amber;
        g.lineWidth = 1.05;
        g.beginPath();
        g.moveTo(x-1.7,y-1.7); g.lineTo(x+1.7,y+1.7);
        g.moveTo(x-1.7,y+1.7); g.lineTo(x+1.7,y-1.7);
        g.stroke();
      }
    }
    if (this.future.length) {
      g.beginPath();
      g.moveTo(...shown);
      if (mix < 1) g.lineTo(...this.current);
      for (const p of this.future) g.lineTo(...p);
      g.lineWidth = 1;
      g.setLineDash([2.35, 2.25]);
      g.strokeStyle = blue;
      g.stroke();
      g.setLineDash([]);
      for (const p of this.future) dot(g, p, .72, blue);
    }
    const size = this.agent.width / s;
    g.drawImage(this.agent, shown[0] - size/2, shown[1] - size/2, size, size);
    if (this.target) {
      dot(g, this.target, 6, null, '#ffffffdf', 1.9);
      dot(g, this.target, 6, null, '#00985b', 1.15);
    }
    g.restore();
  }
}
