// Game entry: renderer, scene, input, the fixed-step simulation loop, saving, and HUD wiring.
import * as THREE from 'three';
import { Colony, CHAMBERS } from './sim/colony.js';
import { ColonyView } from './render/view.js';
import { CameraRig } from './render/camera.js';
import { HUD } from './ui/hud.js';
import { Audio2 } from './audio.js';
import { NEST_Y } from './render/environment.js';
import { terrainHeight, NEST } from './sim/world.js';

const SAVE_KEY = 'ant-colony-save-v1';
const SIM_STEP = 0.1;     // seconds of colony time per simulation tick
const SEED = 20240611;

// ---- Renderer, scene, lights ----------------------------------------------------
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9d8ee);
scene.fog = new THREE.Fog(0xbfe3f2, 80, 260);
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 600);

scene.add(new THREE.HemisphereLight(0xd6f0ff, 0x4a3b22, 1.0));
const sun = new THREE.DirectionalLight(0xfff1d6, 1.7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 220 });
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);

// ---- Colony: load the save or start a new one ------------------------------------
function loadColony() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) return { colony: Colony.fromJSON(JSON.parse(raw).colony), history: JSON.parse(raw).history || [] };
  } catch (e) { console.warn('Save could not be loaded; starting fresh.', e); }
  return { colony: Colony.create(SEED), history: [] };
}
const loaded = loadColony();
const colony = loaded.colony;
const view = new ColonyView(scene, colony);
const cam = new CameraRig(camera);
cam.target.set(colony.queen.x, 0, colony.queen.z);
const audio = new Audio2();
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const ndc = new THREE.Vector2();

const game = {
  colony, view, cam, audio, camera,
  speed: 1, lastSpeed: 1,
  underground: false,       // manual cutaway toggle
  selection: null,          // {kind, id}
  buildType: null,
  queenGoal: null,          // {x,z,enter} when the queen is walking on her own
  history: loaded.history,
  setSpeed(v) { if (v === 0) { this.lastSpeed = this.speed || 1; this.speed = 0; } else { this.speed = v; this.lastSpeed = v; } },
  togglePause() { this.setSpeed(this.speed === 0 ? this.lastSpeed : 0); },
  toggleUnderground() { this.underground = !this.underground; },
  toggleObserver() { cam.setObserver(!cam.observer); if (!cam.observer) cam.stopFollow(); },
  select(sel) { this.selection = sel; view.setSelection(sel); },
  startBuild(type) { this.buildType = type; this.hud.renderAll(true); },
  cancelBuild() { this.buildType = null; view.hoverRing.visible = false; },
  focusPoint(x, z) { cam.focus(x, terrainHeight(x, z) + 1, z); },
  followSelected() {
    const s = this.selection;
    if (!s || !['ant', 'predator', 'queen'].includes(s.kind)) { colony.log('Select an ant or spider to follow it.', 'info'); return; }
    if (s.kind === 'queen') { cam.setObserver(false); return; }
    cam.follow(s.kind, s.id);
  },
  save(manual) {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ colony: colony.toJSON(), history: this.history.slice(-200) }));
      if (manual) colony.log('Game saved.', 'good');
    } catch (e) { colony.log('Saving failed (storage full?).', 'warn'); }
  },
  newGame() { localStorage.removeItem(SAVE_KEY); location.reload(); },
};
const hud = new HUD(game);
game.hud = hud;
hud.minimapCanvas = document.getElementById('minimap');
hud.renderAll(true);

// ---- Input -----------------------------------------------------------------------
const keys = new Set();
const isTyping = () => document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
window.addEventListener('keydown', e => {
  if (isTyping()) return;
  const k = e.key.toLowerCase();
  keys.add(k);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'tab'].includes(k)) e.preventDefault();
  if (e.repeat) return;
  if (k === ' ') game.togglePause();
  else if (k === '1') game.setSpeed(1);
  else if (k === '2') game.setSpeed(2);
  else if (k === '4') game.setSpeed(4);
  else if (k === 'g') game.toggleUnderground();
  else if (k === 'o') game.toggleObserver();
  else if (k === 'c') { cam.setObserver(false); cam.stopFollow(); }
  else if (k === 'f') game.followSelected();
  else if (k === 'e') colony.layEgg(true);
  else if (k === 'b') hud.openModal('build');
  else if (k === 'tab') { hud.openModal('roster'); }
  else if (k === 'escape') { game.cancelBuild(); game.queenGoal = null; hud.closeModal(); }
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

let drag = null;
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  audio.ensure();
  audio.startWind();
  drag = { button: e.button, x: e.clientX, y: e.clientY, moved: 0 };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  setPointer(e);
  if (!drag) { if (game.buildType) updateHover(); return; }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  if (drag.button === 2) cam.rotate(-dx * 0.006, dy * 0.004);
  else if (drag.button === 1) {
    cam.observer = true; cam.followId = null;
    const f = cam.forward(), r = cam.right(), s = cam.dist * 0.0022;
    cam.target.addScaledVector(r, -dx * s).addScaledVector(f, -dy * s);
  }
});
canvas.addEventListener('pointerup', e => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.button === 0 && d.moved < 6) click(e, e.shiftKey);
});
canvas.addEventListener('wheel', e => { cam.zoom(e.deltaY > 0 ? 1.12 : 0.89); e.preventDefault(); }, { passive: false });

function setPointer(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}
function groundHit() {
  const p = new THREE.Vector3();
  return raycaster.ray.intersectPlane(groundPlane, p) ? p : null;
}
function updateHover() {
  const p = groundHit();
  const ring = view.hoverRing;
  if (!p) { ring.visible = false; return; }
  const ok = colony.canPlaceChamber(game.buildType, p.x, p.z) === null;
  ring.visible = true;
  ring.position.set(p.x, terrainHeight(p.x, p.z) + 0.15, p.z);
  ring.material.color.set(ok ? 0x7bd389 : 0xff5c5c);
  ring.scale.setScalar(CHAMBERS[game.buildType].cost ? 3.4 : 3);
}

function click(e, shift) {
  setPointer(e);
  if (game.buildType) {
    const p = groundHit();
    if (p) {
      const id = colony.placeChamber(game.buildType, p.x, p.z);
      if (id) { game.cancelBuild(); }
    }
    return;
  }
  const hit = view.pick(raycaster);
  if (shift) {
    const p = groundHit();
    if (p) { game.queenGoal = { x: p.x, z: p.z, enter: false }; colony.log('The queen is walking there.', 'info'); }
    return;
  }
  if (!hit) { game.select(null); return; }
  if (hit.kind === 'ground') { game.select(null); return; }
  if (hit.kind === 'entrance') {
    game.select({ kind: 'entrance' });
    game.queenGoal = { x: NEST.x, z: NEST.z, enter: true };
    colony.log('The queen is heading for the entrance.', 'info');
    return;
  }
  if (hit.kind === 'queen') { game.select({ kind: 'queen', id: 0 }); return; }
  if (hit.kind === 'egg') { game.select({ kind: 'egg', id: hit.id }); return; }
  if (hit.kind === 'puddle') { game.select({ kind: 'puddle', id: hit.id }); return; }
  if (hit.kind === 'bush') { game.select({ kind: 'bush', id: hit.id }); return; }
  if (hit.kind === 'item' || hit.kind === 'chamber' || hit.kind === 'ant' || hit.kind === 'predator') { game.select({ kind: hit.kind, id: hit.id }); return; }
  game.select(null);
}

// Minimap click: look at that location.
document.getElementById('minimap').addEventListener('click', e => hud.minimapClick(e.currentTarget, e));


// ---- Follow target ----------------------------------------------------------------
function followPosition() {
  const s = game.selection;
  if (!cam.followId) return null;
  if (cam.followKind === 'ant') {
    const rig = view.rigs.get(cam.followId);
    if (!rig || !colony.getAnt(cam.followId) || colony.getAnt(cam.followId).dead) { cam.stopFollow(); return null; }
    return new THREE.Vector3(rig.x, rig.y + 0.4, rig.z);
  }
  if (cam.followKind === 'predator') {
    const rig = view.predMeshes.get(cam.followId);
    if (!rig) { cam.stopFollow(); return null; }
    return new THREE.Vector3(rig.x, terrainHeight(rig.x, rig.z) + 0.5, rig.z);
  }
  void s;
  return null;
}

// ---- Main loop ---------------------------------------------------------------------
let last = performance.now();
let simAcc = 0;
let lastAutosave = performance.now();
let lastSample = 0;
let lastEventSeen = colony.events.length ? colony.events[colony.events.length - 1].id : 0;
let t = 0;
const tmpV = new THREE.Vector3();

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  t += dt;

  // Movement: W/A/S/D moves the queen (camera-relative); in observer or follow modes it pans the camera.
  let fwd = 0, side = 0;
  if (keys.has('w') || keys.has('arrowup')) fwd += 1;
  if (keys.has('s') || keys.has('arrowdown')) fwd -= 1;
  if (keys.has('d') || keys.has('arrowright')) side += 1;
  if (keys.has('a') || keys.has('arrowleft')) side -= 1;
  if (keys.has('q') || keys.has('arrowleft')) { /* Q/E free for other actions */ }
  const moving = fwd !== 0 || side !== 0;
  if (moving && (cam.observer || cam.followId)) {
    if (cam.followId) cam.stopFollow();
    const f = cam.forward(), r = cam.right();
    const s = 26 * dt * Math.max(0.5, cam.dist / 18);
    cam.target.addScaledVector(f, fwd * s).addScaledVector(r, side * s);
    cam.observer = true;
  } else if (!cam.observer) {
    if (moving) {
      const f = cam.forward(), r = cam.right();
      const vx = f.x * fwd + r.x * side, vz = f.z * fwd + r.z * side;
      colony.moveQueen(vx, vz, dt);
      game.queenGoal = null;
    } else if (game.queenGoal) {
      const g = game.queenGoal;
      const q = colony.queen;
      const dx = g.x - q.x, dz = g.z - q.z, d = Math.hypot(dx, dz);
      if (d < 0.8) {
        if (g.enter && q.layer === 'surface') colony.toggleQueenLayer();
        game.queenGoal = null;
      } else {
        colony.moveQueen(dx / d, dz / d, dt);
      }
    }
  }

  // Simulation (fixed step, scaled by the time control)
  if (game.speed > 0) {
    simAcc += dt * game.speed;
    let steps = 0;
    while (simAcc >= SIM_STEP && steps < 40) {
      colony.tick(SIM_STEP);
      simAcc -= SIM_STEP;
      steps++;
    }
    if (steps === 40) simAcc = 0;
  }
  // Notifications: sound and banner for new events.
  for (const ev of colony.events) {
    if (ev.id <= lastEventSeen) continue;
    lastEventSeen = ev.id;
    if (ev.level === 'danger' || ev.level === 'good') audio.cue(ev.level);
    if (ev.level === 'danger') hud.banner(ev.text, 'danger');
    else if (ev.level === 'warn' && /empty|breach|entrance|spider/i.test(ev.text)) hud.banner(ev.text, 'warn');
  }
  // History for the statistics chart (every 30 colony seconds)
  if (colony.time - lastSample >= 30) {
    lastSample = colony.time;
    game.history.push({ t: colony.time, pop: colony.liveAnts().length + 1 });
    if (game.history.length > 400) game.history.shift();
  }

  // Scene sync and camera
  const underground = game.underground || colony.queen.layer === 'nest';
  view.sync(dt, t, underground);
  const q = colony.queen;
  const qy = q.layer === 'nest' ? NEST_Y + 1.2 : terrainHeight(q.x, q.z) + 1.2;
  tmpV.set(view.queenRig ? view.queenRig.x : q.x, qy, view.queenRig ? view.queenRig.z : q.z);
  const fp = followPosition();
  cam.update(dt, tmpV, fp);

  // Sun follows the camera target so shadows stay sharp around the action.
  sun.position.set(cam.target.x + 40, 70, cam.target.z + 30);
  sun.target.position.copy(cam.target);
  sun.target.updateMatrixWorld();

  // Selection of a followed ant must end if it died
  if (game.selection && game.selection.kind === 'ant' && !colony.getAnt(game.selection.id)) game.select(null);

  renderer.render(scene, camera);
  hud.update(dt);
  view.setSelection(game.selection);

  if (now - lastAutosave > 60000) { lastAutosave = now; game.save(false); }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
window.addEventListener('beforeunload', () => game.save(false));

game.setSpeed(1);
requestAnimationFrame(frame);



