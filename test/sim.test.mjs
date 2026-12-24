// Headless checks: run the simulation for a long stretch and verify the core loops work.
import assert from 'node:assert/strict';
import { Colony } from '../src/sim/colony.js';

const c = Colony.create(11);
c.queen.layer = 'nest'; c.queen.x = 1.5; c.queen.z = -1.5; // the queen walks into the nest
const dt = 0.1;
let minHealthSeen = 100;
const steps = 60 * 60 * 10; // 10 simulated minutes

// Plan a few chambers during the run to exercise construction.
let planned = false;
for (let i = 0; i < steps; i++) {
  if (!planned && c.time > 30) {
    c.storage.sugar += 30;
    c.placeChamber('storage', 12, 6);
    c.placeChamber('rest', -10, 8);
    c.placeChamber('infirmary', 8, -12);
    planned = true;
  }
  c.tick(dt);
  if (i % 600 === 0) c.rebalance();
  for (const a of c.ants.values()) {
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.z), `ant ${a.id} has non-finite position`);
    minHealthSeen = Math.min(minHealthSeen, a.health);
  }
  if (c.liveAnts().length === 0) break;
}

const s = c.summary();
console.log('summary', JSON.stringify({ time: Math.round(c.time), pop: s.population, roles: s.roles, storage: s.storage, eggs: s.eggs, chambers: s.chambers, pending: s.chambersPending, explored: s.explored.toFixed(2), stats: s.stats }));

assert.ok(c.stats.born > 0, 'eggs should hatch into new workers');
assert.ok(c.stats.eggs > 0, 'queen should lay eggs');
assert.ok(s.stats.delivered.sugar > 0, 'foragers should deliver sugar to storage');
assert.ok(s.stats.delivered.water > 0, 'water collectors should deliver water');
assert.ok(c.chambers.filter(ch => ch.status === 'done').length >= 4, 'builders should finish chambers');
assert.ok(s.explored > 0.05, 'scouts/workers should reveal fog');
assert.ok(c.stats.died >= 0);

// Save / load round trip keeps the state.
const saved = JSON.parse(JSON.stringify(c.toJSON()));
const c2 = Colony.fromJSON(saved);
assert.equal(c2.ants.size, c.ants.size);
assert.equal(c2.storage.sugar, c.storage.sugar);
c2.tick(dt);
console.log('all sim checks passed');
