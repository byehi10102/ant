// Smoke test for the 3D view layer without a GPU: builds the scene graph, runs the simulation,
// and syncs the view for many frames (both surface and underground modes).
import * as THREE from 'three';
import { Colony } from '../src/sim/colony.js';
import { ColonyView } from '../src/render/view.js';
import { createAntRig, animateAnt } from '../src/render/antModel.js';

const scene = new THREE.Scene();
const colony = Colony.create(5);
const view = new ColonyView(scene, colony);
let t = 0;
for (let i = 0; i < 1500; i++) {
  colony.tick(0.1);
  if (i % 3 === 0) {
    t += 0.1;
    view.sync(0.1, t, i > 1000); // switch to underground view for the last frames
  }
}
view.sync(0.1, t, true);
const meshes = scene.children.length;
let drawables = 0;
scene.traverse(o => { if (o.isMesh || o.isInstancedMesh) drawables++; });
console.log('ants rendered:', view.rigs.size, 'predators:', view.predMeshes.size, 'chambers:', view.chamberMeshes.size, 'drawables:', drawables, 'scene children:', meshes);
if (!view.rigs.size) throw new Error('no ant rigs were created');
if (!view.queenRig) throw new Error('queen rig missing');

// Animation of every state must run without throwing and keep transforms finite.
const rig = createAntRig('worker');
for (const state of ['idle', 'goto_item', 'haul', 'dig', 'tend', 'feed', 'attack', 'rest', 'heal', 'dead', 'patrol']) {
  for (let k = 0; k < 30; k++) animateAnt(rig, { speed: 2, state, alarm: k % 2, lunge: k % 3 ? 0.2 : 0, injured: state === 'heal', dead: state === 'dead' }, k * 0.05, 0.05);
  rig.root.updateMatrixWorld(true);
  for (const leg of rig.legs) if (!Number.isFinite(leg.holder.rotation.y)) throw new Error('leg rotation NaN in ' + state);
}
console.log('animation states OK; legs:', rig.legs.length, 'antennae:', rig.antennae.length, 'mandibles:', rig.mandibles.length);

// Picking helper: a ray through the nest should be able to hit something.
const ray = new THREE.Raycaster(new THREE.Vector3(0, 6, 8), new THREE.Vector3(0, -0.5, -1).normalize());
const hit = view.pick(ray);
console.log('pick result:', hit && hit.kind);
console.log('view smoke test passed');
