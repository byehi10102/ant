// Colony state and simulation tick: population, queen, eggs, nest chambers,
// storage counters (derived from real stock changes), job rebalancing, predators, events.
import { World, NEST, dist, HALF } from './world.js';
import { updateAnt, go, ANT_R } from './ai.js';
import { clamp } from './rng.js';

export const ROLES = {
  forager: { label: 'Foragers', desc: 'Collect sugar and protein from the forest' },
  water: { label: 'Water collectors', desc: 'Drink at puddles and carry water home' },
  builder: { label: 'Diggers & builders', desc: 'Excavate and finish chambers' },
  nurse: { label: 'Nurses', desc: 'Tend eggs; speeds up hatching' },
  attendant: { label: 'Queen attendants', desc: 'Bring stored sugar to the queen' },
  guard: { label: 'Guards', desc: 'Patrol the entrance and fight predators' },
  scout: { label: 'Scouts', desc: 'Explore the fog of war' },
  idle: { label: 'Unassigned', desc: 'Reserve pool; waits in the nest' },
};
export const ROLE_KEYS = ['forager', 'water', 'builder', 'nurse', 'attendant', 'guard', 'scout'];

export const CHAMBERS = {
  nursery: { label: 'Nursery', cost: 6, desc: 'Required for egg laying. Nurses tend brood here.' },
  storage: { label: 'Food storage', cost: 5, desc: '+30 food and +20 water capacity.' },
  rest: { label: 'Resting chamber', cost: 4, desc: 'Workers recover energy about twice as fast.' },
  infirmary: { label: 'Infirmary', cost: 8, desc: 'Injured workers heal about 2.5x faster.' },
  waste: { label: 'Waste chamber', cost: 3, desc: 'Corpses are removed from the nest at once.' },
};

const NAMES = ['Mira', 'Tobi', 'Lark', 'Fenn', 'Juno', 'Kade', 'Oona', 'Pip', 'Rue', 'Sol', 'Bram', 'Nell',
  'Cass', 'Ivo', 'Wren', 'Dax', 'Hazel', 'Otis', 'Pia', 'Quill', 'Rook', 'Sable', 'Tansy', 'Ulla', 'Vex',
  'Willa', 'Yara', 'Zed', 'Ash', 'Birch', 'Clover', 'Dune', 'Ember', 'Flint', 'Gorse', 'Heath', 'Ilex',
  'Jasper', 'Kestrel', 'Lumen', 'Moss', 'Nettle', 'Opal', 'Pebble', 'Rowan', 'Sorrel', 'Thistle', 'Umber'];

const DIRS = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];
export function dirName(x, z) {
  const a = Math.atan2(z - NEST.z, x - NEST.x);
  const i = (Math.round(a / (Math.PI / 4)) + 8) % 8;
  return DIRS[i];
}

export class Colony {
  constructor(seed = 7) {
    this.seedUsed = seed;
    this.world = new World(seed);
    this.rng = this.world.rng;
    this.time = 0;
    this.nextAntId = 1;
    this.nextEggId = 1;
    this.nextChamberId = 1;
    this.nextEventId = 1;
    this.ants = new Map();
    this.squads = {};          // name -> { members: [ids], role }
    this.events = [];
    this.eggs = [];
    this.predators = [];
    this.predatorTimer = 60;
    this.spoil = 0;            // dirt pebbles piled at the entrance
    this.storage = { sugar: 0, protein: 0, water: 0 };
    this.delivered = { sugar: 0, protein: 0, water: 0 };
    this.stats = { born: 0, died: 0, eggs: 0, predatorsKilled: 0 };
    this.targets = { forager: 10, water: 3, builder: 3, nurse: 2, attendant: 1, guard: 3, scout: 2 };
    this.autoLay = true;
    this.autoJobs = true;
    this.layTimer = 0;
    this.rebalanceTimer = 0;
    this.warn = {};
    this.lastExplored = 0;
    this.chambers = [];
    this.queen = { x: 1.5, z: -1.5, layer: 'nest', energy: 100, health: 100, heading: 0, moving: false };
    this.chambers.push({ id: this.nextChamberId++, type: 'entrance', x: 0, z: 0, size: 2, depth: 1, status: 'done', progress: 1 });
    this.chambers.push({ id: this.nextChamberId++, type: 'queen', x: 1.5, z: -1.5, size: 4, depth: 3, status: 'done', progress: 1 });
    this.chambers.push({ id: this.nextChamberId++, type: 'nursery', x: -3, z: -4, size: 3.2, depth: 4.5, status: 'done', progress: 1 });
    this.log('Your colony has settled at the forest edge.', 'good');
    this.log('Tip: click the entrance (or walk the queen into it) to go underground.', 'info');
  }

  static create(seed = 7) {
    const c = new Colony(seed);
    c.storage.sugar = 10;
    c.storage.protein = 6;
    c.storage.water = 12;
    const starting = ['scout', 'scout', 'forager', 'forager', 'forager', 'forager', 'water', 'water', 'builder', 'nurse', 'guard'];
    // The colony starts above ground around the entrance; the queen walks in to begin laying.
    for (const r of starting) c.spawnAnt({ role: r, layer: 'surface', x: NEST.x + c.rng.range(-3, 3), z: NEST.z + c.rng.range(-3, 3) });
    for (let i = 0; i < 4; i++) c.spawnAnt({ role: 'idle', layer: 'surface', x: NEST.x + c.rng.range(-3, 3), z: NEST.z + c.rng.range(-3, 3) });
    c.queen = { x: 3, z: -2.5, layer: 'surface', energy: 100, health: 100, heading: 0, moving: false };
    c.reveal(NEST.x, NEST.z, 16);
    return c;
  }

  // ---- Logging -----------------------------------------------------------
  log(text, level = 'info', ref = null) {
    this.events.push({ id: this.nextEventId++, t: this.time, text, level, ref });
    if (this.events.length > 400) this.events.shift();
  }

  // ---- Population ---------------------------------------------------------
  makeName(id) { return `${NAMES[id % NAMES.length]}`; }

  spawnAnt(opts = {}) {
    const id = this.nextAntId++;
    const a = {
      id, name: opts.name ?? this.makeName(id), role: opts.role ?? 'idle',
      age: 0, lifespan: 1200 + this.rng.range(0, 600),
      health: 100, energy: 100, exp: 0,
      skills: { forage: 0, build: 0, combat: 0, explore: 0 },
      x: opts.x ?? NEST.x, z: opts.z ?? NEST.z, layer: opts.layer ?? 'nest', heading: 0,
      moving: false, speed: 0,
      state: 'idle', stateTime: 0, target: null, carry: null, dig: 0, tendT: 0,
      injured: false, dead: false, deathCause: null, corpseTime: 0,
      squad: null, foe: null, fightCd: 0, lunge: 0, alarm: 0, note: '',
      history: [], wander: 0,
    };
    this.ants.set(id, a);
    if (opts.born) { this.stats.born++; }
    return a;
  }

  getAnt(id) { return this.ants.get(id) || null; }

  liveAnts() { const out = []; for (const a of this.ants.values()) if (!a.dead) out.push(a); return out; }

  roleCounts() {
    const counts = { idle: 0 };
    for (const r of ROLE_KEYS) counts[r] = 0;
    for (const a of this.ants.values()) if (!a.dead) counts[a.role] = (counts[a.role] || 0) + 1;
    return counts;
  }

  killAnt(a, cause) {
    if (a.dead) return;
    a.dead = true;
    a.deathCause = cause;
    a.state = 'dead';
    a.speed = 0;
    if (a.carry) { // release anything being carried
      const carry = a.carry;
      a.carry = null;
      if (carry.itemId) {
        const it = this.world.items.get(carry.itemId);
        if (it) { it.carriers = it.carriers.filter(id => id !== a.id); if (!it.carriers.length) it.carried = false; }
      }
    }
    this.stats.died++;
    const level = cause === 'old age' ? 'info' : 'danger';
    this.log(`${a.name} (#${a.id}) died: ${cause}.`, level, a.id);
    // Corpses feed the colony: in the nest they are recycled into protein stores; outside they become food to carry.
    if (a.layer === 'nest') this.storage.protein += 1;
    else this.world.addItem({ kind: 'protein', amount: 1, weight: 1, x: a.x, z: a.z, maxAge: 200, name: 'Fallen worker' });
    a.corpseTime = this.hasChamber('waste') ? 1 : 60;
  }

  setRole(id, role) {
    const a = this.getAnt(id);
    if (!a || a.dead || !(role in ROLES)) return;
    if (a.role === role) return;
    a.role = role;
    a.target = null;
    if (a.carry) { /* keep carrying until the current trip ends */ }
    if (['idle', 'wait'].includes(a.state)) { a.state = 'idle'; a.stateTime = 0; }
  }

  setTarget(role, value) {
    if (!(role in this.targets)) return;
    this.autoJobs = false;   // manual priorities turn off automatic balancing
    this.targets[role] = clamp(Math.round(value), 0, 200);
    this.rebalance();
  }

  // Automatic job balance: targets follow population shares, so growing colonies
  // keep their workforce busy. Manual changes switch this off.
  applyAutoJobs() {
    const n = this.liveAnts().length;
    const share = { forager: 0.45, water: 0.07, builder: 0.12, nurse: 0.06, attendant: 0.03, guard: 0.08, scout: 0.04 };
    for (const r of Object.keys(share)) this.targets[r] = Math.max(1, Math.round(n * share[r]));
  }

  rebalance() {
    if (this.autoJobs) this.applyAutoJobs();
    // Emergency: when food runs low, idle reserve workers switch to foraging until stores recover.
    const emergency = this.storage.sugar < 10;
    if (emergency) {
      let n = 0;
      for (const a of this.ants.values()) {
        if (n >= 4 || a.dead || a.squad || a.role !== 'idle' || a.injured || a.energy < 30) continue;
        a.role = 'forager'; a.emergency = true; a.state = 'idle'; a.target = null; n++;
      }
      if (n && (this.warn.emergency || 0) <= 0) { this.log(`Food is low: ${n} reserve workers switched to foraging.`, 'warn'); this.warn.emergency = 40; }
    } else if (this.storage.sugar > 30) {
      for (const a of this.ants.values()) {
        if (a.emergency && !a.dead && ['idle', 'wait'].includes(a.state)) { a.emergency = false; a.role = 'idle'; a.state = 'idle'; }
      }
    }
    const counts = this.roleCounts();
    for (const role of ['scout', ...ROLE_KEYS.filter(r => r !== 'scout')]) {
      let need = this.targets[role] - counts[role];
      if (need > 0) {
        for (const a of this.ants.values()) {
          if (need <= 0) break;
          if (a.dead || a.squad || a.role !== 'idle' || a.injured || a.energy < 30) continue;
          a.role = role; a.state = 'idle'; a.target = null; a.stateTime = 0;
          need--; counts[role]++; counts.idle--;
        }
      } else if (need < 0) {
        for (const a of this.ants.values()) {
          if (need >= 0) break;
          if (a.dead || a.squad || a.role !== role) continue;
          if (['idle', 'wait'].includes(a.state)) { a.role = 'idle'; a.state = 'idle'; need++; }
        }
      }
    }
  }

  // Squads: named groups with a shared role.
  createSquad(name, ids) {
    const clean = (name || '').trim().slice(0, 24) || `Squad ${Object.keys(this.squads).length + 1}`;
    const members = ids.filter(id => this.ants.has(id));
    for (const sq of Object.values(this.squads)) sq.members = sq.members.filter(id => !members.includes(id));
    this.squads[clean] = { members, role: null };
    for (const id of members) this.ants.get(id).squad = clean;
    this.log(`Squad "${clean}" formed with ${members.length} workers.`, 'info');
    return clean;
  }

  assignSquad(name, role) {
    const sq = this.squads[name];
    if (!sq) return;
    sq.role = role;
    for (const id of sq.members) { const a = this.ants.get(id); if (a && !a.dead) this.setRole(id, role); }
  }

  disbandSquad(name) {
    const sq = this.squads[name];
    if (!sq) return;
    for (const id of sq.members) { const a = this.ants.get(id); if (a) a.squad = null; }
    delete this.squads[name];
  }

  renameAnt(id, name) {
    const a = this.getAnt(id);
    if (a && name.trim()) a.name = name.trim().slice(0, 16);
  }

  // ---- Nest helpers --------------------------------------------------------
  hasChamber(type) { return this.chambers.some(c => c.type === type && c.status === 'done'); }
  countChambers(type) { return this.chambers.filter(c => c.type === type && c.status === 'done').length; }

  // Capacity is per resource type. Storage chambers raise every cap.
  capOf(kind) {
    const n = this.countChambers('storage');
    if (kind === 'sugar') return 40 + 30 * n;
    if (kind === 'protein') return 20 + 20 * n;
    return 60 + 20 * n; // water
  }
  full(kind) { return (this.storage[kind] || 0) >= this.capOf(kind); }

  addStock(kind, n) {
    if (kind in this.storage) this.storage[kind] += n;
    this.delivered[kind] = (this.delivered[kind] || 0) + n;
  }

  nearestChamber(type, x, z) {
    let best = null, bd = Infinity;
    for (const ch of this.chambers) {
      if (ch.type !== type || ch.status !== 'done') continue;
      const d = dist(x, z, ch.x, ch.z);
      if (d < bd) { bd = d; best = ch; }
    }
    return best;
  }

  restPoint(a) {
    const ch = this.nearestChamber('rest', a.x, a.z);
    if (ch) return { x: ch.x, z: ch.z, restChamber: true };
    const q = this.chambers.find(c => c.type === 'queen');
    return { x: q.x, z: q.z, restChamber: false };
  }

  infirmaryPoint(a) {
    const ch = this.nearestChamber('infirmary', a.x, a.z);
    if (ch) return { x: ch.x, z: ch.z, infirmary: true };
    return this.restPoint(a);
  }

  storagePoint(a) {
    const ch = this.nearestChamber('storage', a.x, a.z);
    if (ch) return { x: ch.x, z: ch.z };
    const q = this.chambers.find(c => c.type === 'queen');
    return { x: q.x, z: q.z };
  }

  spoilPoint(a) {
    const ang = (a.id * 2.399) % (Math.PI * 2);
    return { x: NEST.x + Math.cos(ang) * 4.5, z: NEST.z + Math.sin(ang) * 4.5 };
  }

  digRate(a) { return 0.035 * (1 + 0.1 * a.skills.build); }

  // Chamber placement: costs sugar up front; the chamber then has to be dug by workers.
  canPlaceChamber(type, x, z) {
    const spec = CHAMBERS[type];
    if (!spec) return 'Unknown chamber type.';
    if (dist(x, z, NEST.x, NEST.z) > 22) return 'Too far from the entrance (max 22 units).';
    if (dist(x, z, NEST.x, NEST.z) < 4) return 'Too close to the entrance.';
    const size = 3.4;
    for (const o of this.world.obstacles) if (dist(o.x, o.z, x, z) < o.r + size) return 'Blocked by a rock or root.';
    for (const ch of this.chambers) if (dist(ch.x, ch.z, x, z) < ch.size + size + 1) return 'Overlaps another chamber.';
    if (this.storage.sugar < spec.cost) return `Needs ${spec.cost} sugar (have ${this.storage.sugar}).`;
    return null;
  }

  placeChamber(type, x, z) {
    const err = this.canPlaceChamber(type, x, z);
    if (err) { this.log(err, 'warn'); return false; }
    const spec = CHAMBERS[type];
    this.storage.sugar -= spec.cost;
    const ch = { id: this.nextChamberId++, type, x, z, size: 3.4, depth: 3.5 + this.rng.range(0, 2.5), status: 'planned', progress: 0 };
    this.chambers.push(ch);
    this.log(`Blueprint placed: ${spec.label}. Workers must dig it out.`, 'info');
    return ch.id;
  }

  completeChamber(ch) {
    ch.status = 'done';
    ch.progress = 1;
    this.log(`Construction complete: ${CHAMBERS[ch.type].label}.`, 'good');
    if (ch.type === 'nursery') this.log('A nursery is ready. The queen can now lay eggs.', 'good');
  }

  // ---- Queen ---------------------------------------------------------------
  moveQueen(dx, dz, dt) {
    const q = this.queen;
    const sp = 4.2;
    const len = Math.hypot(dx, dz);
    q.moving = len > 0.01;
    if (!q.moving) return;
    q.x += (dx / len) * sp * dt;
    q.z += (dz / len) * sp * dt;
    q.heading = Math.atan2(dz, dx);
    if (q.layer === 'surface') {
      this.world.collide(q, 0.9);
      if (dist(q.x, q.z, NEST.x, NEST.z) < 1.4) { q.layer = 'nest'; q.x = NEST.x; q.z = NEST.z; this.log('The queen walked into the nest.', 'good'); }
    } else {
      const d = dist(q.x, q.z, NEST.x, NEST.z);
      if (d > 24) { const k = 24 / d; q.x = NEST.x + (q.x - NEST.x) * k; q.z = NEST.z + (q.z - NEST.z) * k; }
    }
    this.reveal(q.x, q.z, 7);
  }

  toggleQueenLayer() {
    const q = this.queen;
    if (q.layer === 'nest') {
      if (dist(q.x, q.z, NEST.x, NEST.z) > 3) { this.log('The queen must be near the entrance to leave the nest.', 'warn'); return; }
      q.layer = 'surface';
      q.x = NEST.x + 1.5; q.z = NEST.z + 1.5;
      this.log('The queen came out into the forest.', 'info');
    } else {
      if (dist(q.x, q.z, NEST.x, NEST.z) > 3) { this.log('Walk to the entrance to go underground.', 'warn'); return; }
      q.layer = 'nest';
      q.x = 1.5; q.z = -1.5;
      this.log('The queen went underground.', 'info');
    }
  }

  canLayEgg() {
    const q = this.queen;
    if (q.layer !== 'nest') return 'The queen must be inside the nest.';
    if (!this.hasChamber('nursery')) return 'Build a nursery chamber first.';
    if (this.storage.sugar < 1 || this.storage.protein < 1) return 'Needs 1 sugar and 1 protein in storage.';
    if (q.energy < 20) return 'The queen is too tired to lay.';
    return null;
  }

  layEgg(manual = false) {
    const err = this.canLayEgg();
    if (err) { if (manual) this.log(err, 'warn'); return false; }
    this.storage.sugar -= 1;
    this.storage.protein -= 1;
    this.queen.energy -= 12;
    // Lay in the nursery with the fewest eggs.
    const nurseries = this.chambers.filter(c => c.type === 'nursery' && c.status === 'done');
    let best = nurseries[0];
    for (const n of nurseries) if (this.eggs.filter(e => e.chamberId === n.id).length < this.eggs.filter(e => e.chamberId === best.id).length) best = n;
    this.eggs.push({ id: this.nextEggId++, chamberId: best.id, x: best.x + this.rng.range(-0.8, 0.8), z: best.z + this.rng.range(-0.8, 0.8), progress: 0, hatchAt: 40 });
    this.stats.eggs++;
    this.log('Your queen has laid an egg.', 'good');
    return true;
  }

  // ---- Fog & discoveries ----------------------------------------------------
  reveal(x, z, r) {
    const res = this.world.reveal(x, z, r);
    for (const f of res.found) {
      if (f.type === 'item') {
        const o = f.obj;
        if (o.kind === 'sugar' && o.weight >= 2) this.log(`Discovered fallen fruit to the ${dirName(o.x, o.z)} (needs two workers).`, 'good');
        else if (o.kind === 'sugar') this.log(`Discovered berries to the ${dirName(o.x, o.z)}.`, 'info');
        else this.log(`Discovered a dead insect (protein) to the ${dirName(o.x, o.z)}.`, 'good');
      } else if (f.type === 'puddle') this.log(`Discovered a water source to the ${dirName(f.obj.x, f.obj.z)}.`, 'info');
      else if (f.type === 'bush') this.log(`Discovered a berry bush to the ${dirName(f.obj.x, f.obj.z)}.`, 'info');
    }
    const frac = this.world.revealedFraction();
    const milestone = Math.floor(frac * 10) / 10;
    if (milestone > this.lastExplored + 0.0001) { this.lastExplored = milestone; this.log(`Explored ${Math.round(milestone * 100)}% of the forest.`, 'good'); }
  }

  // ---- Predators ------------------------------------------------------------
  nearestPredator(x, z, r) {
    let best = null, bd = r;
    for (const p of this.predators) { const d = dist(p.x, p.z, x, z); if (d < bd) { bd = d; best = p; } }
    return best;
  }

  hitPredator(p, dmg, attacker) {
    p.hp -= dmg;
    p.hitBy = attacker.id;
    if (p.hp <= 0) {
      this.predators = this.predators.filter(x => x !== p);
      this.stats.predatorsKilled++;
      attacker.skills.combat += 0.5;
      this.world.addItem({ kind: 'protein', amount: 4, weight: 2, x: p.x, z: p.z, maxAge: 400, name: 'Spider' });
      this.log(`A spider was defeated by ${attacker.name}'s squad. Its body is food now.`, 'good');
    }
  }

  spawnPredator() {
    const ang = this.rng.range(0, Math.PI * 2);
    const r = 62;
    const x = clamp(NEST.x + Math.cos(ang) * r, -HALF + 4, HALF - 4);
    const z = clamp(NEST.z + Math.sin(ang) * r, -HALF + 4, HALF - 4);
    const p = { id: this.world.id(), kind: 'spider', x, z, hp: 45, maxHp: 45, wanderX: x, wanderZ: z, wanderT: 0, attackCd: 0, lunge: 0, hitBy: null, seen: false, nestAlert: false };
    this.predators.push(p);
    return p;
  }

  updatePredators(dt) {
    this.predatorTimer -= dt;
    const cap = Math.min(4, 1 + Math.floor(this.time / 600));
    if (this.predatorTimer <= 0 && this.predators.length < cap) {
      const p = this.spawnPredator();
      this.log('A spider has entered your territory!', 'danger');
      this.predatorTimer = this.rng.range(150, 240);
      void p;
    } else if (this.predatorTimer <= 0) this.predatorTimer = 30;

    const ants = this.liveAnts();
    for (const p of this.predators) {
      p.attackCd = Math.max(0, p.attackCd - dt);
      p.lunge = Math.max(0, p.lunge - dt);
      if (!p.seen && this.world.isRevealed(p.x, p.z)) {
        p.seen = true;
        this.log(`A spider was spotted to the ${dirName(p.x, p.z)}.`, 'warn');
      }
      // Hunt the closest surface ant within range.
      let target = null, bd = 4.5;
      for (const a of ants) {
        if (a.layer !== 'surface') continue;
        const d = dist(a.x, a.z, p.x, p.z);
        if (d < bd) { bd = d; target = a; }
      }
      if (target) {
        p.state = 'hunt';
        const dx = target.x - p.x, dz = target.z - p.z, d = Math.hypot(dx, dz);
        if (d > 1.4) { const s = Math.min(d, 2.4 * dt); p.x += dx / d * s; p.z += dz / d * s; }
        else if (p.attackCd <= 0) {
          target.health -= 4 + this.rng.range(0, 3);
          target.alarm = 6;
          if (!target.injured && target.health < 55) target.injured = true;
          target.history.push('Attacked by a spider');
          if (target.history.length > 12) target.history.shift();
          p.attackCd = 1.2;
          p.lunge = 0.35;
        }
      } else {
        p.wanderT -= dt;
        if (p.wanderT <= 0 || dist(p.x, p.z, p.wanderX, p.wanderZ) < 2) {
          const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(15, 45);
          p.wanderX = NEST.x + Math.cos(a) * r; p.wanderZ = NEST.z + Math.sin(a) * r;
          p.wanderT = 10;
        }
        const dx = p.wanderX - p.x, dz = p.wanderZ - p.z, d = Math.hypot(dx, dz);
        if (d > 0.1) { const s = Math.min(d, 1.3 * dt); p.x += dx / d * s; p.z += dz / d * s; }
      }
      this.world.collide(p, 1.8);
      const dn = dist(p.x, p.z, NEST.x, NEST.z);
      if (dn < 9 && !p.nestAlert) { p.nestAlert = true; if ((this.warn.nest || 0) <= 0) { this.log('A predator is at the nest entrance!', 'danger'); this.warn.nest = 45; } }
      if (dn > 14) p.nestAlert = false;
    }
  }

  // ---- Eggs -----------------------------------------------------------------
  updateEggs(dt) {
    const hatched = [];
    for (const e of this.eggs) {
      let nurses = 0;
      for (const a of this.ants.values()) {
        if (!a.dead && a.role === 'nurse' && a.state === 'tend' && dist(a.x, a.z, e.x, e.z) < 4) nurses++;
      }
      e.progress += dt * (1 + 0.6 * Math.min(nurses, 4));
      if (e.progress >= e.hatchAt) hatched.push(e);
    }
    for (const e of hatched) {
      this.eggs = this.eggs.filter(x => x !== e);
      const ch = this.chambers.find(c => c.id === e.chamberId);
      this.spawnAnt({ role: 'idle', layer: 'nest', x: e.x, z: e.z, born: true });
      this.log(`A new worker hatched${ch ? ` in the ${CHAMBERS[ch.type].label.toLowerCase()}` : ''}.`, 'good');
    }
  }

  // ---- Main tick (fixed step, called by the game loop) ----------------------
  tick(dt) {
    this.time += dt;
    this.world.update(dt);
    for (const ev of this.world.events.splice(0)) this.log(ev.text, ev.level);

    // Queen: slow energy drain; she eats sugar if she is in the nest and hungry.
    const q = this.queen;
    q.energy = clamp(q.energy - 0.15 * dt, 0, 100);
    if (q.layer === 'nest' && q.energy < 40 && this.storage.sugar > 0) {
      this.storage.sugar -= 1; q.energy = Math.min(100, q.energy + 30);
    }
    if (q.layer === 'surface') {
      for (const it of this.world.items.values()) {
        if (it.kind === 'sugar' && !it.carried && dist(it.x, it.z, q.x, q.z) < 1.2 && q.energy < 80) {
          this.world.items.delete(it.id); q.energy = Math.min(100, q.energy + 10 * it.amount); this.log('The queen ate fallen food in the forest.', 'info');
          break;
        }
      }
    }
    if (q.health < 100) q.health = Math.min(100, q.health + 0.2 * dt);

    // Water is needed by everyone. Running dry hurts every worker.
    const drinkers = this.liveAnts().length;
    this.storage.water = Math.max(0, this.storage.water - drinkers * 0.005 * dt);
    this.thirsty = this.storage.water <= 0;
    if (this.thirsty && (this.warn.thirst || 0) <= 0) { this.log('Water stores are empty! Workers are dehydrating.', 'danger'); this.warn.thirst = 60; }
    if (this.thirsty) for (const a of this.ants.values()) if (!a.dead) a.health -= 0.3 * dt;
    if (this.thirsty) q.health -= 0.1 * dt;
    if (this.autoLay) {
      this.layTimer += dt;
      if (this.layTimer >= 12) { this.layTimer = 0; this.layEgg(false); }
    }

    this.updateEggs(dt);
    this.updatePredators(dt);

    for (const a of [...this.ants.values()]) {
      if (a.dead) { a.corpseTime -= dt; if (a.corpseTime <= 0) this.ants.delete(a.id); continue; }
      if (a.layer === 'surface') this.reveal(a.x, a.z, a.role === 'scout' ? 9 : 5);
      updateAnt(this, a, dt);
    }

    this.cleanupClaims();

    this.rebalanceTimer -= dt;
    if (this.rebalanceTimer <= 0) { this.rebalanceTimer = 2; this.rebalance(); }

    // Spoil piles and storage warnings
    this.checkWarnings(dt);
  }

  cleanupClaims() {
    for (const it of this.world.items.values()) {
      if (!it.carriers.length) continue;
      it.carriers = it.carriers.filter(id => {
        const a = this.ants.get(id);
        return a && !a.dead && (a.carry?.itemId === it.id || a.target?.ref === it.id);
      });
      if (!it.carriers.length && it.carried) it.carried = false;
    }
  }

  checkWarnings(dt) {
    for (const k of Object.keys(this.warn)) this.warn[k] -= dt;
    const pop = this.liveAnts().length;
    const sugar = this.storage.sugar;
    if (pop > 0 && sugar === 0 && (this.warn.food || 0) <= 0) {
      this.log('Food storage is empty! Workers will starve.', 'danger');
      this.warn.food = 60;
    } else if (sugar > 0 && sugar < 5 && (this.warn.low || 0) <= 0) {
      this.log('Food storage is running low.', 'warn');
      this.warn.low = 90;
    }
    if (this.queen.energy < 20 && (this.warn.queen || 0) <= 0) {
      this.log('The queen is exhausted. Store more sugar for her.', 'warn');
      this.warn.queen = 60;
    }
  }

  // ---- Summaries for the UI ---------------------------------------------------
  summary() {
    const rc = this.roleCounts();
    const workers = this.liveAnts().length;
    return {
      time: this.time,
      population: workers + 1,
      workers,
      roles: rc,
      available: rc.idle,
      eggs: this.eggs.length,
      storage: { ...this.storage, caps: { sugar: this.capOf('sugar'), protein: this.capOf('protein'), water: this.capOf('water') } },
      spoil: this.spoil,
      predators: this.predators.length,
      explored: this.world.revealedFraction(),
      weather: this.world.weather,
      chambers: this.chambers.filter(c => c.status === 'done').length,
      chambersPending: this.chambers.filter(c => c.status !== 'done').length,
      stats: { ...this.stats, delivered: { ...this.delivered } },
    };
  }

  // ---- Save / load ------------------------------------------------------------
  toJSON() {
    return {
      version: 1, seed: this.seedUsed, time: this.time, world: this.world.toJSON(),
      nextAntId: this.nextAntId, nextEggId: this.nextEggId, nextChamberId: this.nextChamberId, nextEventId: this.nextEventId,
      ants: [...this.ants.values()], squads: this.squads, events: this.events.slice(-200), eggs: this.eggs,
      predators: this.predators, predatorTimer: this.predatorTimer, spoil: this.spoil, storage: this.storage,
      delivered: this.delivered, stats: this.stats, targets: this.targets, autoLay: this.autoLay, autoJobs: this.autoJobs, layTimer: this.layTimer,
      rebalanceTimer: this.rebalanceTimer, warn: this.warn, lastExplored: this.lastExplored, chambers: this.chambers,
      queen: this.queen,
    };
  }

  static fromJSON(o) {
    const c = Object.create(Colony.prototype);
    c.seedUsed = o.seed;
    c.world = World.fromJSON(o.world);
    c.rng = c.world.rng;
    Object.assign(c, {
      time: o.time, nextAntId: o.nextAntId, nextEggId: o.nextEggId, nextChamberId: o.nextChamberId, nextEventId: o.nextEventId,
      squads: o.squads, events: o.events, eggs: o.eggs, predators: o.predators, predatorTimer: o.predatorTimer, spoil: o.spoil,
      storage: o.storage, delivered: o.delivered, stats: o.stats, targets: o.targets, autoLay: o.autoLay, autoJobs: o.autoJobs, layTimer: o.layTimer,
      rebalanceTimer: o.rebalanceTimer, warn: o.warn, lastExplored: o.lastExplored, chambers: o.chambers, queen: o.queen,
    });
    c.ants = new Map(o.ants.map(a => [a.id, a]));
    c.chambers = o.chambers;
    return c;
  }
}

export { go, ANT_R };
