// Forest world model: terrain, obstacles, food and water sources, fog of war, weather.
// Pure data + logic (no rendering), so it can be tested headlessly.
import { Rng, clamp } from './rng.js';

export const HALF = 80;            // world spans -80..80 on X and Z
export const FOG_CELL = 4;         // fog-of-war cell size
export const FOG_N = (HALF * 2) / FOG_CELL;
export const NEST = { x: 0, z: 0 }; // nest entrance

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

export function terrainHeight(x, z) {
  const flat = smooth(9, 18, Math.hypot(x, z)); // keep the nest area level
  const h = Math.sin(x * 0.05) * Math.cos(z * 0.043) * 1.8
          + Math.sin((x + z) * 0.11) * 0.45
          + Math.cos(x * 0.027 - z * 0.031) * 1.4;
  return h * flat;
}

export class World {
  constructor(seed = 7) {
    this.rng = new Rng(seed);
    this.nextId = 1;
    this.time = 0;
    this.obstacles = [];   // {id, kind:'tree'|'rock'|'root'|'bush', x, z, r}
    this.items = new Map(); // food/protein items on the ground or being carried
    this.puddles = [];     // {id, x, z, r, water, maxWater, discovered}
    this.bushes = [];      // {id, x, z, r, berries, maxBerries, regrow, discovered}
    this.trees = [];       // {id, x, z, r, fruitTimer}
    this.fog = new Uint8Array(FOG_N * FOG_N);
    this.revealCount = 0;
    this.weather = 'sunny';
    this.weatherTimer = 90;
    this.fruitTimer = 25;
    this.insectTimer = 40;
    this.events = [];
    this.populate();
  }

  id() { return this.nextId++; }

  nearNest(x, z, m) { return dist(x, z, NEST.x, NEST.z) < m; }

  canPlace(x, z, r) {
    if (Math.abs(x) > HALF - 3 - r || Math.abs(z) > HALF - 3 - r) return false;
    if (this.nearNest(x, z, 13 + r)) return false;
    for (const o of this.obstacles) if (dist(o.x, o.z, x, z) < o.r + r + 1.2) return false;
    return true;
  }

  randomPoint(margin = 0) {
    return { x: this.rng.range(-HALF + margin, HALF - margin), z: this.rng.range(-HALF + margin, HALF - margin) };
  }

  placeObstacle(kind, rMin, rMax, tries = 80) {
    for (let i = 0; i < tries; i++) {
      const p = this.randomPoint(5);
      const r = this.rng.range(rMin, rMax);
      if (this.canPlace(p.x, p.z, r)) {
        const o = { id: this.id(), kind, x: p.x, z: p.z, r };
        this.obstacles.push(o);
        return o;
      }
    }
    return null;
  }

  populate() {
    for (let i = 0; i < 9; i++) {
      const t = this.placeObstacle('tree', 3.2, 4.2);
      if (t) this.trees.push({ id: t.id, x: t.x, z: t.z, r: t.r, fruitTimer: this.rng.range(5, 40) });
    }
    for (let i = 0; i < 45; i++) this.placeObstacle('rock', 0.8, 2.4);
    for (let i = 0; i < 35; i++) this.placeObstacle('root', 0.6, 1.3);
    for (let i = 0; i < 9; i++) {
      const b = this.placeObstacle('bush', 2.0, 2.6);
      if (b) this.bushes.push({ id: b.id, x: b.x, z: b.z, r: b.r, berries: this.rng.int(3, 6), maxBerries: 6, regrow: this.rng.range(10, 25), discovered: false });
    }
    for (let i = 0; i < 12 && this.puddles.length < 6; i++) {
      const p = this.randomPoint(10);
      if (this.canPlace(p.x, p.z, 3) ) {
        const maxWater = 60;
        this.puddles.push({ id: this.id(), x: p.x, z: p.z, r: this.rng.range(2.5, 4), water: this.rng.range(30, maxWater), maxWater, discovered: false });
      }
    }
    for (let i = 0; i < 5; i++) this.spawnFruit();
    for (let i = 0; i < 10; i++) this.spawnInsect();
  }

  addItem(o) {
    const it = { id: this.id(), kind: 'sugar', amount: 1, weight: 1, x: 0, z: 0, discovered: false,
      carriers: [], carried: false, age: 0, maxAge: 300, ...o };
    this.items.set(it.id, it);
    return it;
  }

  spawnFruit() {
    if (!this.trees.length) return null;
    const count = [...this.items.values()].filter(i => i.kind === 'sugar' && i.weight >= 2 && !i.carried).length;
    if (count >= 14) return null;
    const t = this.rng.pick(this.trees);
    const a = this.rng.range(0, Math.PI * 2);
    const d = t.r + 1.5 + this.rng.range(0, 2.5);
    const x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
    if (Math.abs(x) > HALF - 2 || Math.abs(z) > HALF - 2) return null;
    return this.addItem({ kind: 'sugar', amount: 5, weight: 2, x, z, maxAge: 240, name: 'Fallen fruit' });
  }

  spawnInsect() {
    const count = [...this.items.values()].filter(i => i.kind === 'protein' && !i.carried).length;
    if (count >= 30) return null;
    for (let i = 0; i < 20; i++) {
      const p = this.randomPoint(4);
      if (!this.nearNest(p.x, p.z, 16) && this.canPlace(p.x, p.z, 0.5)) {
        return this.addItem({ kind: 'protein', amount: 3, weight: 1, x: p.x, z: p.z, maxAge: 300, name: 'Dead insect' });
      }
    }
    return null;
  }

  // Collision: push a circular body out of obstacles and keep it inside the world.
  collide(p, r) {
    for (const o of this.obstacles) {
      const dx = p.x - o.x, dz = p.z - o.z;
      const d = Math.hypot(dx, dz), min = o.r + r;
      if (d < min) {
        if (d < 1e-6) { p.x += min; continue; }
        const k = (min - d) / d;
        p.x += dx * k; p.z += dz * k;
      }
    }
    p.x = clamp(p.x, -HALF + 1, HALF - 1);
    p.z = clamp(p.z, -HALF + 1, HALF - 1);
  }

  nearestObstacle(x, z, range) {
    let best = null, bd = range;
    for (const o of this.obstacles) {
      const d = dist(o.x, o.z, x, z) - o.r;
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }

  // ---- Fog of war -------------------------------------------------------
  cellIndex(x, z) {
    const i = Math.floor((x + HALF) / FOG_CELL), j = Math.floor((z + HALF) / FOG_CELL);
    if (i < 0 || j < 0 || i >= FOG_N || j >= FOG_N) return -1;
    return j * FOG_N + i;
  }

  isRevealed(x, z) {
    const idx = this.cellIndex(x, z);
    return idx >= 0 && this.fog[idx] === 1;
  }

  revealedFraction() {
    let n = 0;
    for (let i = 0; i < this.fog.length; i++) n += this.fog[i];
    return n / this.fog.length;
  }

  // Reveals a disc. Returns newly discovered sources so the colony can log them.
  reveal(x, z, r) {
    const found = [];
    let changed = 0;
    const i0 = Math.max(0, Math.floor((x - r + HALF) / FOG_CELL));
    const i1 = Math.min(FOG_N - 1, Math.floor((x + r + HALF) / FOG_CELL));
    const j0 = Math.max(0, Math.floor((z - r + HALF) / FOG_CELL));
    const j1 = Math.min(FOG_N - 1, Math.floor((z + r + HALF) / FOG_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = -HALF + (i + 0.5) * FOG_CELL, cz = -HALF + (j + 0.5) * FOG_CELL;
        const idx = j * FOG_N + i;
        if (this.fog[idx] === 0 && dist(cx, cz, x, z) <= r + FOG_CELL * 0.5) {
          this.fog[idx] = 1;
          changed++;
        }
      }
    }
    if (changed) {
      this.revealCount += changed;
      for (const it of this.items.values()) {
        if (!it.discovered && this.isRevealed(it.x, it.z)) { it.discovered = true; found.push({ type: 'item', obj: it }); }
      }
      for (const p of this.puddles) {
        if (!p.discovered && this.isRevealed(p.x, p.z)) { p.discovered = true; found.push({ type: 'puddle', obj: p }); }
      }
      for (const b of this.bushes) {
        if (!b.discovered && this.isRevealed(b.x, b.z)) { b.discovered = true; found.push({ type: 'bush', obj: b }); }
      }
    }
    return { changed, found };
  }

  // ---- Time-based ecosystem ----------------------------------------------
  update(dt) {
    this.time += dt;

    this.weatherTimer -= dt;
    if (this.weatherTimer <= 0) {
      const next = this.rng.pick(['sunny', 'sunny', 'cloudy', 'rain']);
      this.weatherTimer = this.rng.range(60, 120);
      if (next !== this.weather) {
        this.weather = next;
        this.events.push({ text: `Weather changed: ${next}.`, level: 'info' });
      }
    }

    for (const p of this.puddles) {
      if (this.weather === 'rain') p.water = Math.min(p.maxWater, p.water + 3 * dt);
      else if (this.weather === 'sunny') p.water -= 0.12 * dt;
      else p.water -= 0.05 * dt;
    }
    const before = this.puddles.length;
    this.puddles = this.puddles.filter(p => p.water > 0 || !p.discovered);
    if (this.puddles.length < before) this.events.push({ text: 'A puddle has dried up.', level: 'info' });

    this.fruitTimer -= dt;
    if (this.fruitTimer <= 0) { this.spawnFruit(); this.fruitTimer = this.rng.range(35, 70); }

    this.insectTimer -= dt;
    if (this.insectTimer <= 0) { this.spawnInsect(); this.insectTimer = this.rng.range(5, 10); }

    for (const b of this.bushes) {
      if (b.berries < b.maxBerries) {
        b.regrow -= dt;
        if (b.regrow <= 0) { b.berries++; b.regrow = this.rng.range(12, 22); }
      }
    }

    for (const [id, it] of this.items) {
      if (it.carried || it.carriers.length) continue;
      it.age += dt;
      if (it.age > it.maxAge) this.items.delete(id);
    }
  }

  // ---- Persistence --------------------------------------------------------
  toJSON() {
    return {
      rng: this.rng.s, nextId: this.nextId, time: this.time, obstacles: this.obstacles,
      items: [...this.items.values()], puddles: this.puddles, bushes: this.bushes, trees: this.trees,
      fog: Array.from(this.fog), weather: this.weather, weatherTimer: this.weatherTimer,
      fruitTimer: this.fruitTimer, insectTimer: this.insectTimer,
    };
  }

  static fromJSON(o) {
    const w = Object.create(World.prototype);
    w.rng = new Rng(1); w.rng.s = o.rng;
    w.nextId = o.nextId; w.time = o.time; w.obstacles = o.obstacles;
    w.items = new Map(o.items.map(i => [i.id, i]));
    w.puddles = o.puddles; w.bushes = o.bushes; w.trees = o.trees;
    w.fog = Uint8Array.from(o.fog);
    w.revealCount = w.fog.reduce((s, v) => s + v, 0);
    w.weather = o.weather; w.weatherTimer = o.weatherTimer;
    w.fruitTimer = o.fruitTimer; w.insectTimer = o.insectTimer;
    w.events = [];
    return w;
  }
}
