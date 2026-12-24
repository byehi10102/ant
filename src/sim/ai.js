// Individual ant behaviour: a per-ant state machine driven by role, needs, and events.
// Ants are simulated cheaply (plain objects, no per-frame physics); the renderer
// only interpolates their positions.
import { NEST, dist } from './world.js';
import { clamp } from './rng.js';

export const BASE_SPEED = 3.0;
export const ANT_R = 0.55;
const ARRIVE = 0.9;

// One movement step toward (tx,tz) in the current layer. Returns true on arrival.
function step(c, a, dt, tx, tz, mul = 1, arriveR = ARRIVE) {
  const dx = tx - a.x, dz = tz - a.z;
  const d = Math.hypot(dx, dz);
  if (d <= arriveR) return true;
  let sp = BASE_SPEED * mul;
  if (a.injured) sp *= 0.5;
  if (a.carry) sp *= 0.85;
  if (a.energy < 10) sp *= 0.6;
  const s = Math.min(d, sp * dt);
  a.x += (dx / d) * s;
  a.z += (dz / d) * s;
  a.heading = Math.atan2(dz, dx);
  a.speed = sp;
  a.moving = true;
  if (a.layer === 'surface') c.world.collide(a, ANT_R);
  return dist(a.x, a.z, tx, tz) <= arriveR;
}

// Walk to a target in `layer`. Surface<->nest transitions happen at the entrance.
export function go(c, a, dt, tx, tz, layer, mul = 1, arriveR = ARRIVE) {
  if (a.layer !== layer) {
    if (step(c, a, dt, NEST.x, NEST.z, mul, 0.8)) {
      a.layer = layer;
      a.x = NEST.x; a.z = NEST.z;
      if (layer === 'nest') a.history.push(`Entered the nest`);
    }
    return false;
  }
  return step(c, a, dt, tx, tz, mul, arriveR);
}

const NEEDS_STATES = ['idle', 'wait', 'rest', 'heal', 'eat'];

export function updateAnt(c, a, dt) {
  a.moving = false;
  a.speed = 0;
  a.stateTime += dt;
  a.age += dt;
  a.lunge = Math.max(0, a.lunge - dt);
  a.fightCd = Math.max(0, a.fightCd - dt);
  a.alarm = Math.max(0, a.alarm - dt);

  // Metabolism and health
  const working = !NEEDS_STATES.includes(a.state);
  a.energy = clamp(a.energy - (0.12 + (working ? 0.1 : 0)) * dt, 0, 100);
  if (a.energy <= 0) a.health -= 1.0 * dt;
  else if (a.health < 100 && a.energy > 30) a.health = Math.min(100, a.health + 0.25 * dt);
  if (a.health <= 0) return c.killAnt(a, a.energy <= 0 ? 'starvation' : 'injuries');
  if (a.age >= a.lifespan) return c.killAnt(a, 'old age');

  if (!a.injured && a.health < 55) {
    a.injured = true;
    dropCarry(c, a);
    a.state = 'heal';
    c.log(`${a.name} was injured and is returning to the nest.`, 'warn', a.id);
    a.history.push('Injured');
  }
  if (a.injured && a.health >= 92) {
    a.injured = false;
    a.state = 'idle';
    c.log(`${a.name} has recovered and returned to work.`, 'good', a.id);
  }

  // Alarm: non-guards retreat underground when attacked.
  if (a.alarm > 0 && a.role !== 'guard' && a.state !== 'attack' && a.state !== 'flee' && a.state !== 'heal') {
    dropCarry(c, a);
    a.state = 'flee';
    a.stateTime = 0;
  }

  switch (a.state) {
    case 'attack': return attack(c, a, dt);
    case 'flee': return flee(c, a, dt);
    case 'heal': return heal(c, a, dt);
    case 'rest': return rest(c, a, dt);
    default: break;
  }
  if (a.energy < 20) { dropCarry(c, a); a.state = 'rest'; a.stateTime = 0; return; }
  if (a.role === 'guard' && !a.injured && (a.state === 'patrol' || a.state === 'idle' || a.state === 'wait')) {
    const p = c.nearestPredator(a.x, a.z, 9);
    if (p) { a.state = 'attack'; a.foe = p.id; a.stateTime = 0; return; }
  }
  return work(c, a, dt);
}

export function dropCarry(c, a) {
  const carry = a.carry;
  a.carry = null;
  if (carry && carry.itemId) {
    const it = c.world.items.get(carry.itemId);
    if (it) {
      it.carriers = it.carriers.filter(id => id !== a.id);
      if (!it.carriers.length) it.carried = false;
    }
  }
}

function flee(c, a, dt) {
  const p = c.restPoint(a);
  if (go(c, a, dt, p.x, p.z, 'nest', 1.3, 1.0)) { a.state = 'wait'; a.stateTime = 0; }
}

function heal(c, a, dt) {
  const p = c.infirmaryPoint(a);
  if (go(c, a, dt, p.x, p.z, 'nest', 0.9, 1.0)) {
    const rate = p.infirmary ? 5 : 2;
    a.health = Math.min(100, a.health + rate * dt);
  }
}

function rest(c, a, dt) {
  const p = c.restPoint(a);
  if (!go(c, a, dt, p.x, p.z, 'nest', 0.9, 1.0)) return;
  if (a.energy < 40 && c.storage.sugar > 0) {
    c.storage.sugar -= 1;
    a.energy = Math.min(100, a.energy + 70);
    a.history.push('Ate stored sugar');
  } else {
    a.energy = Math.min(100, a.energy + (p.restChamber ? 6 : 3) * dt);
  }
  if (a.energy >= 90) { a.state = 'idle'; a.stateTime = 0; }
}

function work(c, a, dt) {
  switch (a.state) {
    case 'idle': return assign(c, a);
    case 'wait': {
      if (a.stateTime > 2.5) { a.state = 'idle'; a.stateTime = 0; }
      const p = c.restPoint(a);
      go(c, a, dt, p.x, p.z, 'nest', 0.6, 1.5);
      return;
    }
    case 'goto_item': return gotoItem(c, a, dt);
    case 'await_team': return awaitTeam(c, a, dt);
    case 'goto_bush': return gotoBush(c, a, dt);
    case 'pick': return pickBerry(c, a, dt);
    case 'goto_water': return gotoWater(c, a, dt);
    case 'drink': return drink(c, a, dt);
    case 'haul': return haul(c, a, dt);
    case 'goto_site': return gotoSite(c, a, dt);
    case 'dig': return dig(c, a, dt);
    case 'haul_dirt': return haulDirt(c, a, dt);
    case 'tend': return tend(c, a, dt);
    case 'fetch': return fetch(c, a, dt);
    case 'feed': return feed(c, a, dt);
    case 'patrol': return patrol(c, a, dt);
    case 'scout': return scout(c, a, dt);
    default: a.state = 'idle';
  }
}

// ---- Job selection ------------------------------------------------------
function assign(c, a) {
  a.note = '';
  switch (a.role) {
    case 'forager': return findForage(c, a);
    case 'water': return findWater(c, a);
    case 'builder': return findSite(c, a);
    case 'nurse': return findEgg(c, a);
    case 'attendant': {
      if (c.queen.layer === 'nest' && c.queen.energy < 60 && c.storage.sugar > 0) { a.state = 'fetch'; a.stateTime = 0; }
      else { a.state = 'wait'; a.stateTime = 0; }
      return;
    }
    case 'guard': a.state = 'patrol'; a.target = null; a.stateTime = 0; return;
    case 'scout': return findScoutTarget(c, a);
    default: a.state = 'wait'; a.stateTime = 0;
  }
}

function findForage(c, a) {
  // Protein is only gathered while the store is not well stocked, so sugar foragers are not drowned out.
  const wantProtein = c.storage.protein < 25;
  let best = null, bd = Infinity;
  for (const it of c.world.items.values()) {
    if (!it.discovered || it.carried || it.kind === 'water' || c.full(it.kind)) continue;
    if (it.kind === 'protein' && !wantProtein) continue;
    const need = it.weight >= 2 ? 2 : 1;
    if (it.carriers.length >= need) continue;
    if (it.carriers.length > 0 && need === 1) continue;
    const d = dist(a.x, a.z, it.x, it.z);
    if (d < bd) { bd = d; best = it; }
  }
  let bush = null, bb = Infinity;
  for (const b of c.world.bushes) {
    if (!b.discovered || b.berries <= 0 || c.full('sugar') || dist(b.x, b.z, NEST.x, NEST.z) > 45) continue;
    const d = dist(a.x, a.z, b.x, b.z);
    if (d < bb) { bb = d; bush = b; }
  }
  // Sugar is the scarcer need: prefer a nearby bush over a distant item.
  if (bush && (!best || bb <= bd || c.storage.sugar < 20 && bb < bd * 1.5)) {
    a.state = 'goto_bush'; a.target = { ref: bush.id }; a.stateTime = 0; return;
  }
  if (best) {
    best.carriers.push(a.id);
    a.state = 'goto_item';
    a.target = { ref: best.id };
    a.stateTime = 0;
    return;
  }
  a.state = 'wait'; a.stateTime = 0; a.note = c.full('sugar') ? 'Sugar storage full' : 'No food found';
}

function gotoItem(c, a, dt) {
  const it = c.world.items.get(a.target.ref);
  if (!it || it.carried) { releaseClaim(c, a); a.state = 'idle'; return; }
  if (!go(c, a, dt, it.x, it.z, 'surface', 1, 1.0)) return;
  const need = it.weight >= 2 ? 2 : 1;
  if (!it.carriers.includes(a.id)) it.carriers.push(a.id);
  if (it.carriers.length >= need) return pickup(c, it);
  a.state = 'await_team';
  a.stateTime = 0;
}

function awaitTeam(c, a, dt) {
  const it = c.world.items.get(a.target.ref);
  if (!it || it.carried) { releaseClaim(c, a); a.state = 'idle'; return; }
  const need = it.weight >= 2 ? 2 : 1;
  if (it.carriers.length >= need) return pickup(c, it);
  if (a.stateTime > 12) {
    // No helper came: carry it alone, slowly.
    it.carriers = [a.id];
    pickup(c, it);
    a.history.push('Carried a heavy item alone');
  }
}

// Everyone in the team that is physically at the item starts hauling.
function pickup(c, it) {
  it.carried = true;
  const team = it.carriers.map(id => c.ants.get(id)).filter(x => x && !x.dead);
  it.carriers = [];
  for (const m of team) {
    if (dist(m.x, m.z, it.x, it.z) > 3) { // too far away: release
      m.state = 'idle'; m.target = null; continue;
    }
    it.carriers.push(m.id);
    m.carry = { kind: it.kind, amount: it.amount, itemId: it.id };
    m.state = 'haul';
    m.stateTime = 0;
    m.target = null;
    m.history.push(`Picked up ${it.name || it.kind}`);
  }
  if (!it.carriers.length) it.carried = false;
}

function releaseClaim(c, a) {
  for (const it of c.world.items.values()) {
    if (it.carriers.includes(a.id)) {
      it.carriers = it.carriers.filter(id => id !== a.id);
      if (!it.carriers.length && it.carried) it.carried = false;
    }
  }
  a.target = null;
}

function gotoBush(c, a, dt) {
  const b = c.world.bushes.find(x => x.id === a.target.ref);
  if (!b || b.berries <= 0) { a.state = 'idle'; return; }
  if (go(c, a, dt, b.x, b.z, 'surface', 1, b.r + 1.2)) { a.state = 'pick'; a.stateTime = 0; }
}

function pickBerry(c, a, dt) {
  if (a.stateTime < 1.5) return;
  const b = c.world.bushes.find(x => x.id === a.target.ref);
  if (b && b.berries > 0) {
    b.berries--;
    a.carry = { kind: 'sugar', amount: 1, itemId: null };
    a.skills.forage += 0.05;
    a.state = 'haul';
    a.stateTime = 0;
    a.history.push('Picked a berry');
  } else { a.state = 'idle'; }
}

function findWater(c, a) {
  if (c.full('water')) { a.state = 'wait'; a.stateTime = 0; a.note = 'Water store full'; return; }
  let best = null, bd = Infinity;
  for (const p of c.world.puddles) {
    if (!p.discovered || p.water < 2) continue;
    const d = dist(a.x, a.z, p.x, p.z);
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) { a.state = 'wait'; a.stateTime = 0; a.note = 'No water found'; return; }
  a.state = 'goto_water';
  a.target = { ref: best.id };
  a.stateTime = 0;
}

function gotoWater(c, a, dt) {
  const p = c.world.puddles.find(x => x.id === a.target.ref);
  if (!p || p.water < 2) { a.state = 'idle'; return; }
  if (go(c, a, dt, p.x, p.z, 'surface', 1, p.r * 0.8)) { a.state = 'drink'; a.stateTime = 0; }
}

function drink(c, a, dt) {
  if (a.stateTime < 2.5) return;
  const p = c.world.puddles.find(x => x.id === a.target.ref);
  if (p && p.water >= 2) {
    p.water -= 2;
    a.carry = { kind: 'water', amount: 2, itemId: null };
    a.skills.forage += 0.05;
    a.state = 'haul';
    a.stateTime = 0;
  } else a.state = 'idle';
}

// Generic carry-home for anything in a.carry (except team items, handled by items).
function haul(c, a, dt) {
  const p = c.storagePoint(a);
  if (a.carry && a.carry.itemId && c.world.items.has(a.carry.itemId)) {
    const it = c.world.items.get(a.carry.itemId);
    it.x = a.x; it.z = a.z;
  }
  if (!go(c, a, dt, p.x, p.z, 'nest', 1, 1.2)) return;
  const carry = a.carry;
  a.carry = null;
  if (!carry) { a.state = 'idle'; return; }
  if (carry.itemId) {
    const it = c.world.items.get(carry.itemId);
    if (it) {
      it.carriers = it.carriers.filter(id => id !== a.id);
      if (it.carriers.length === 0) {
        c.world.items.delete(it.id);
        c.addStock(it.kind, it.amount);
        if (it.weight >= 2) c.log(`A team delivered ${it.name || 'a large food item'} to storage.`, 'good');
      }
    }
  } else {
    c.addStock(carry.kind, carry.amount);
  }
  a.skills.forage += 0.04;
  a.exp += 1;
  a.history.push(`Delivered ${carry.kind} to storage`);
  if (a.history.length > 12) a.history.shift();
  a.state = 'idle';
}

function findSite(c, a) {
  let best = null, bd = Infinity;
  for (const ch of c.chambers) {
    if (ch.status === 'done') continue;
    const d = dist(a.x, a.z, ch.x, ch.z);
    if (d < bd) { bd = d; best = ch; }
  }
  if (!best) { a.state = 'wait'; a.stateTime = 0; a.note = 'No construction'; return; }
  a.state = 'goto_site';
  a.target = { ref: best.id };
  a.stateTime = 0;
}

function gotoSite(c, a, dt) {
  const ch = c.chambers.find(x => x.id === a.target?.ref);
  if (!ch || ch.status === 'done') { a.state = 'idle'; return; }
  if (go(c, a, dt, ch.x, ch.z, 'nest', 1, 1.2)) {
    if (ch.status === 'planned') ch.status = 'digging';
    a.state = 'dig';
    a.dig = 2.5;
    a.stateTime = 0;
  }
}

function dig(c, a, dt) {
  const ch = c.chambers.find(x => x.id === a.target?.ref);
  if (!ch || ch.status === 'done') { a.state = 'idle'; return; }
  ch.progress = Math.min(1, ch.progress + c.digRate(a) * dt);
  a.skills.build += 0.01 * dt;
  a.dig -= dt;
  if (ch.progress >= 1) { c.completeChamber(ch); a.state = 'idle'; return; }
  if (a.dig <= 0) {
    a.carry = { kind: 'dirt', amount: 1, itemId: null };
    a.state = 'haul_dirt';
    a.target = { ref: ch.id };
    a.stateTime = 0;
  }
}

function haulDirt(c, a, dt) {
  const sp = c.spoilPoint(a);
  if (!go(c, a, dt, sp.x, sp.z, 'surface', 1, 0.6)) return;
  a.carry = null;
  c.spoil += 1;
  a.exp += 0.5;
  a.state = 'goto_site';
  a.stateTime = 0;
}

function findEgg(c, a) {
  let best = null, bd = Infinity;
  for (const e of c.eggs) {
    const d = dist(a.x, a.z, e.x, e.z);
    if (d < bd) { bd = d; best = e; }
  }
  if (!best) { a.state = 'wait'; a.stateTime = 0; a.note = 'No brood'; return; }
  a.state = 'tend';
  a.target = { ref: best.id };
  a.tendT = 5;
  a.stateTime = 0;
}

function tend(c, a, dt) {
  const e = c.eggs.find(x => x.id === a.target?.ref);
  if (!e) { a.state = 'idle'; return; }
  if (!go(c, a, dt, e.x, e.z, 'nest', 0.7, 1.4)) return;
  a.tendT -= dt;
  a.skills.build += 0;
  if (a.tendT <= 0) { a.state = 'idle'; a.exp += 0.5; }
}

function fetch(c, a, dt) {
  const p = c.storagePoint(a);
  if (c.queen.layer !== 'nest' || c.queen.energy >= 60) { a.state = 'idle'; return; }
  if (!go(c, a, dt, p.x, p.z, 'nest', 1, 1.2)) return;
  if (c.storage.sugar > 0) {
    c.storage.sugar -= 1;
    a.carry = { kind: 'sugar', amount: 1, itemId: null };
    a.state = 'feed';
    a.stateTime = 0;
  } else a.state = 'idle';
}

function feed(c, a, dt) {
  if (c.queen.layer !== 'nest') { c.storage.sugar += 1; a.carry = null; a.state = 'idle'; return; }
  const q = c.queen;
  if (!go(c, a, dt, q.x, q.z, 'nest', 1, 3.0)) return;
  q.energy = Math.min(100, q.energy + 25);
  a.carry = null;
  a.exp += 1;
  a.skills.forage += 0.02;
  a.history.push('Fed the queen');
  a.state = 'idle';
}

function patrol(c, a, dt) {
  const eng = c.nearestPredator(a.x, a.z, 9);
  if (eng && !a.injured) { a.state = 'attack'; a.foe = eng.id; a.stateTime = 0; return; }
  if (!a.target || a.target.reached) {
    if (!a.target) {
      const ang = c.rng.range(0, Math.PI * 2), r = c.rng.range(4, 11);
      a.target = { x: NEST.x + Math.cos(ang) * r, z: NEST.z + Math.sin(ang) * r, reached: false };
    } else if (a.stateTime > 3) {
      a.target = null;
      a.stateTime = 0;
    }
    return;
  }
  if (go(c, a, dt, a.target.x, a.target.z, 'surface', 0.8, 0.8)) { a.target.reached = true; a.stateTime = 0; }
  if (a.target.reached) a.stateTime = 0;
}

function attack(c, a, dt) {
  const p = c.predators.find(x => x.id === a.foe);
  if (!p || a.injured) { a.state = 'idle'; a.foe = null; return; }
  if (a.layer !== 'surface') { a.layer = 'surface'; a.x = NEST.x; a.z = NEST.z; }
  if (!go(c, a, dt, p.x, p.z, 'surface', 1.15, 1.5)) return;
  if (a.fightCd <= 0) {
    c.hitPredator(p, (5 + a.skills.combat * 1.5) * (0.8 + c.rng.next() * 0.4), a);
    a.fightCd = 0.9;
    a.lunge = 0.35;
  }
}

function findScoutTarget(c, a) {
  let best = null, bd = Infinity;
  for (let k = 0; k < 25; k++) {
    const ang = c.rng.range(0, Math.PI * 2), r = c.rng.range(20, 70);
    const x = NEST.x + Math.cos(ang) * r, z = NEST.z + Math.sin(ang) * r;
    if (Math.abs(x) > 76 || Math.abs(z) > 76) continue;
    if (c.world.isRevealed(x, z)) continue;
    const d = dist(a.x, a.z, x, z);
    if (d < bd) { bd = d; best = { x, z }; }
  }
  if (!best) { a.state = 'wait'; a.stateTime = 0; a.note = 'Map fully explored'; return; }
  a.target = best;
  a.state = 'scout';
  a.stateTime = 0;
}

function scout(c, a, dt) {
  if (!a.target) { a.state = 'idle'; return; }
  if (go(c, a, dt, a.target.x, a.target.z, 'surface', 1.1, 2.0)) {
    a.skills.explore += 0.05;
    a.exp += 0.5;
    a.state = 'idle';
  }
}
