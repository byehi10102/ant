// Procedural, articulated ant rigs. Geometry and materials are shared across all ants
// (instancing-style) so hundreds of ants stay cheap to draw. Each ant animates its six legs,
// antennae and mandibles from its simulation state.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const PALETTE = {
  body: 0xc9612f,      // warm rust-orange thorax
  head: 0x7e2c1a,      // darker head
  gaster: 0x3d2319,    // abdomen
  leg: 0x2a1812,
  eye: 0x101010,
  queenBody: 0xf0b13a, // golden queen
  queenGaster: 0xd9822b,
  spider: 0x2c1f3a,
  spiderMark: 0xd7263d,
};

const M4 = (pos, scale, quat = new THREE.Quaternion()) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...pos), quat, new THREE.Vector3(...scale));

// Bakes a primitive into vertex colours with a transform, dropping attributes that differ between parts.
function paint(geo, color, matrix) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(matrix);
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

// A tube-like segment between two points (used for legs and antennae).
function segment(p0, p1, r, color) {
  const dir = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const len = dir.length();
  const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const cyl = new THREE.CylinderGeometry(r, r * 0.85, len, 6, 1);
  return paint(cyl, color, M4(mid, [1, 1, 1], q));
}
function joint(p, r, color) { return paint(new THREE.SphereGeometry(r, 8, 6), color, M4(p, [1, 1, 1])); }

const ANT_CACHE = {};

// Builds shared geometry for a species: 'worker' | 'queen' | 'spider'
function buildShared(kind) {
  if (ANT_CACHE[kind]) return ANT_CACHE[kind];
  const isQueen = kind === 'queen';
  const isSpider = kind === 'spider';
  const S = isQueen ? 1.35 : 1; // queen's body parts are bigger
  const body = [];
  if (!isSpider) {
    body.push(paint(new THREE.SphereGeometry(1, 16, 12), PALETTE.head, M4([0.95, 0.14, 0], [0.34, 0.3, 0.32])));
    body.push(paint(new THREE.SphereGeometry(1, 10, 8), PALETTE.eye, M4([1.08, 0.22, 0.17], [0.09, 0.09, 0.09])));
    body.push(paint(new THREE.SphereGeometry(1, 10, 8), PALETTE.eye, M4([1.08, 0.22, -0.17], [0.09, 0.09, 0.09])));
    body.push(paint(new THREE.SphereGeometry(1, 16, 12), isQueen ? PALETTE.queenBody : PALETTE.body, M4([0.3, 0.13, 0], [0.4 * S, 0.3 * S, 0.3 * S])));
    body.push(paint(new THREE.SphereGeometry(1, 10, 8), PALETTE.head, M4([-0.12, 0.12, 0], [0.13, 0.13, 0.13])));
    const gScale = isQueen ? 0.95 : 0.56;
    body.push(paint(new THREE.SphereGeometry(1, 16, 12), isQueen ? PALETTE.queenGaster : PALETTE.gaster,
      M4([isQueen ? -0.95 : -0.62, isQueen ? 0.22 : 0.1, 0], [gScale, isQueen ? 0.62 : 0.4, isQueen ? 0.6 : 0.4])));
    // Segment bands on the abdomen for a segmented look
    for (let i = 0; i < 3; i++) {
      const x = -0.55 - (isQueen ? 0.45 : 0.1) * i - (isQueen ? 0.1 : 0);
      body.push(paint(new THREE.TorusGeometry(0.4, 0.035, 5, 14), isQueen ? 0xb8661e : 0x2a1812,
        M4([x, isQueen ? 0.2 : 0.1, 0], [isQueen ? 0.85 : 0.5, isQueen ? 0.6 : 0.4, isQueen ? 0.55 : 0.36], new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)))));
    }
  } else {
    // spider: cephalothorax + abdomen + red marking
    body.push(paint(new THREE.SphereGeometry(1, 16, 12), PALETTE.spider, M4([0.7, 0.45, 0], [0.55, 0.42, 0.5])));
    body.push(paint(new THREE.SphereGeometry(1, 16, 12), PALETTE.spider, M4([-0.25, 0.5, 0], [0.8, 0.6, 0.72])));
    body.push(paint(new THREE.SphereGeometry(1, 12, 8), PALETTE.spiderMark, M4([-0.25, 0.9, 0], [0.22, 0.12, 0.2])));
    for (const x of [0.95, 1.05, 0.85, 1.0]) body.push(paint(new THREE.SphereGeometry(1, 6, 6), PALETTE.spiderMark, M4([x, 0.6, (x - 0.9) * 0.2 + 0.08], [0.06, 0.06, 0.06])));
  }
  const bodyGeo = mergeGeometries(body, false);

  // Six legs: front, middle, rear pairs splayed differently. Each leg pivots at its hip.
  const legs = [];
  const legDefs = isSpider
    ? [[0.7, 0.25, 0.8, 0.9], [0.4, 0.25, 0.9, 0.8], [0.1, 0.2, 0.9, 0.7], [-0.2, 0.2, 0.8, 0.5]]
    : [[0.42, 0.1, 0.5, 0.55], [0.22, 0.1, 0.5, 0.45], [0.02, 0.1, 0.42, 0.4]];
  for (const [hx, hy, reach, drop] of legDefs) {
    const hip = [hx, hy, 0.12];
    const knee = [hx + (isSpider ? 0.2 : 0.2) * (hx > 0.3 ? 1 : 0.6), hy + 0.22 * drop + 0.35, 0.12 + reach * 0.9];
    const foot = [hx + 0.1, 0, 0.12 + reach * 1.35];
    const parts = [
      segment([0, 0, 0], [knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]], isSpider ? 0.05 : 0.035, isSpider ? PALETTE.spider : PALETTE.leg),
      joint([knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]], 0.045, isSpider ? PALETTE.spider : PALETTE.leg),
      segment([knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]], [foot[0] - hip[0], foot[1] - hip[1], foot[2] - hip[2]], 0.025, isSpider ? PALETTE.spider : PALETTE.leg),
    ];
    legs.push({ geo: mergeGeometries(parts, false), hip, reach });
  }

  const antennaGeo = mergeGeometries([
    paint(new THREE.TorusGeometry(0.02, 0.012, 4, 6), PALETTE.leg, M4([0, 0, 0], [1, 1, 1])),
    segment([0, 0, 0], [0.1, 0.3, 0.08], 0.022, PALETTE.leg),
    segment([0.1, 0.3, 0.08], [0.3, 0.45, 0.14], 0.016, PALETTE.leg),
    segment([0.3, 0.45, 0.14], [0.42, 0.42, 0.2], 0.012, PALETTE.leg),
  ], false);

  const mandibleGeo = paint(new THREE.ConeGeometry(0.06, 0.28, 4), isSpider ? PALETTE.spider : PALETTE.head, M4([0.13, 0, 0], [1, 1, 1], new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2))));

  const shared = {
    bodyGeo, legs, antennaGeo, mandibleGeo,
    bodyMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.04 }),
    legMat: new THREE.MeshStandardMaterial({ color: isSpider ? PALETTE.spider : PALETTE.leg, roughness: 0.6 }),
    jointMat: new THREE.MeshStandardMaterial({ color: PALETTE.leg, roughness: 0.6 }),
    mandibleMat: new THREE.MeshStandardMaterial({ color: isSpider ? PALETTE.spider : PALETTE.head, roughness: 0.4 }),
  };
  ANT_CACHE[kind] = shared;
  return shared;
}

// Creates an animated ant rig. Returns { root, body, legs[6], antennae[2], mandibles[2], kind, anim fields }
export function createAntRig(kind = 'worker') {
  const sh = buildShared(kind);
  const root = new THREE.Group();   // position + heading
  const pose = new THREE.Group();   // pitch/roll and lunge
  root.add(pose);
  const bodyMesh = new THREE.Mesh(sh.bodyGeo, sh.bodyMat);
  bodyMesh.castShadow = true;
  pose.add(bodyMesh);

  const legs = [];
  // Each leg geometry is a pair template; mirror it for the opposite side so there are six legs.
  const legSlots = [];
  sh.legs.forEach((leg, pairIdx) => { legSlots.push({ leg, side: 1, pairIdx }); legSlots.push({ leg, side: -1, pairIdx }); });
  legSlots.forEach(({ leg, side, pairIdx }, i) => {
    const holder = new THREE.Group();
    holder.position.set(leg.hip[0], leg.hip[1], side * leg.hip[2]);
    holder.userData.base = side * 0.45 - pairIdx * 0.02;
    holder.userData.y0 = leg.hip[1];
    const mesh = new THREE.Mesh(leg.geo, sh.legMat);
    mesh.scale.z = side;
    mesh.castShadow = true;
    holder.add(mesh);
    pose.add(holder);
    // Tripod gait: front+rear of one side and middle of the other swing together.
    legs.push({ holder, side, pairIdx, phase: (side > 0 ? 0 : Math.PI) + (pairIdx % 2) * Math.PI });
  });

  const antennae = [];
  const mandibles = [];
  for (const side of [1, -1]) {
    const a = new THREE.Group();
    a.position.set(kind === 'spider' ? 0 : 1.0, kind === 'spider' ? 0 : 0.36, side * 0.1);
    const m = new THREE.Mesh(sh.antennaGeo, sh.legMat);
    m.scale.z = side;
    if (kind === 'spider') { a.visible = false; }
    a.add(m);
    pose.add(a);
    antennae.push(a);

    if (kind !== 'spider') {
      const md = new THREE.Group();
      md.position.set(1.12, 0.06, side * 0.08);
      const mm = new THREE.Mesh(sh.mandibleGeo, sh.mandibleMat);
      md.add(mm);
      pose.add(md);
      mandibles.push(md);
    }
  }
  root.traverse(o => { if (o.isMesh) o.userData.kind = 'mesh'; });
  const scale = kind === 'queen' ? 1.55 : kind === 'spider' ? 1.5 : 1;
  pose.scale.setScalar(scale);
  pose.position.y = 0.1;

  return {
    kind, root, pose, body: bodyMesh, legs, antennae, mandibles,
    phase: Math.random() * 6.28, lift: 0, carryMesh: null,
    x: 0, z: 0, y: 0, heading: 0, lunge: 0, dying: 0,
  };
}

// Animates one ant rig from its simulation state. `t` is seconds (real time), `dt` frame time.
export function animateAnt(rig, a, t, dt) {
  const speed = a.speed || 0;
  const moving = speed > 0.05;
  const walkRate = moving ? speed * 3.4 : 0;
  rig.phase += walkRate * dt;
  const state = a.state || 'idle';
  const isWorking = ['dig', 'drink', 'pick', 'tend', 'feed', 'fetch'].includes(state);
  const isDig = state === 'dig' || state === 'haul_dirt';
  const isRest = state === 'rest' || state === 'heal' || state === 'eat';

  // Legs: tripod gait. Idle legs drift; resting legs fold closer to the body.
  for (const leg of rig.legs) {
    const sw = moving ? Math.sin(rig.phase + leg.phase) : 0;
    const lift = moving ? Math.max(0, Math.cos(rig.phase + leg.phase)) : 0;
    const base = leg.holder.userData.base;
    let target = base + sw * 0.5 * (moving ? 1 : 0);
    if (isRest) target = base * 0.5;
    if (isDig && leg.pairIdx === 0) target = base * 0.2 + Math.sin(t * 14) * 0.3;
    if (a.injured && leg.pairIdx === 2 && leg.side > 0) target = base * 0.1; // limp
    leg.holder.rotation.y += (target - leg.holder.rotation.y) * Math.min(1, dt * 14);
    leg.holder.position.y = leg.holder.userData.y0 + (moving ? lift * 0.08 : 0);
  }

  // Antennae: idle sway, faster when scouting or alerted.
  const antSpeed = a.alarm > 0 || state === 'scout' || state === 'attack' ? 14 : 3;
  rig.antennae.forEach((an, i) => {
    an.rotation.x = Math.sin(t * antSpeed + i * 1.7 + rig.phase * 0.2) * 0.25 + (a.alarm > 0 ? 0.3 : 0);
    an.rotation.z = Math.sin(t * 2 + i) * 0.1;
  });

  // Mandibles: snap when digging, attacking, carrying, or feeding.
  const snapping = isWorking || state === 'attack' || state === 'haul' || state === 'haul_dirt' || (a.lunge > 0);
  const snap = snapping ? (0.25 + 0.25 * Math.sin(t * (isDig ? 16 : 9))) : 0.05;
  rig.mandibles.forEach((m, i) => { m.rotation.y = (i === 0 ? 1 : -1) * snap; });

  // Body posture
  const bob = moving ? Math.abs(Math.sin(rig.phase)) * 0.03 : Math.sin(t * 1.6 + rig.phase) * 0.01;
  rig.pose.position.y = 0.1 + bob + (isRest ? -0.08 : 0);
  let pitch = 0;
  if (isDig) pitch = -0.3 + Math.sin(t * 8) * 0.05;     // head down while digging
  if (state === 'tend') pitch = -0.2;                   // bending over eggs
  if (state === 'feed') pitch = 0.1 + Math.sin(t * 6) * 0.05;   // feeding bob
  if (a.lunge > 0 || state === 'attack') pitch = 0.2 * (state === 'attack' ? 1 : 0);
  rig.pose.rotation.z += (pitch - rig.pose.rotation.z) * Math.min(1, dt * 8);

  // Lunge toward a target is shown as a forward push of the pose.
  const lungeX = a.lunge > 0 ? 0.25 : 0;
  rig.pose.position.x += (lungeX - rig.pose.position.x) * Math.min(1, dt * 18);

  // Death: tip over and sink.
  if (a.dead) {
    rig.dying = Math.min(1, rig.dying + dt * 1.5);
    rig.pose.rotation.z = rig.dying * Math.PI / 2;
    rig.pose.position.y = 0.1 - rig.dying * 0.15;
  }
}
