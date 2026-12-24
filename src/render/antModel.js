// Cartoon-style, articulated ant rigs built with three.js.
// Look: toon-shaded segmented bodies with an ink outline and glossy eyes.
// Motion: jointed legs (hip yaw + knee bend) driven by a tripod gait, a spring-driven
// antennae, mandibles, body bob/roll/pitch from speed and turning, and task-specific
// poses (digging, carrying, grooming, feeding, attacking, resting, limping, dying).
// Geometry and materials are shared between all ants of a species.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const PAL = {
  body: 0xc2582c,      // rust thorax
  bodyLight: 0xe0804a, // highlight on the thorax
  head: 0x7d2a18,
  gaster: 0x3a2116,
  gasterBand: 0x6b3a22,
  leg: 0x2b1a11,
  eye: 0x120c09,
  white: 0xffffff,
  ink: 0x120806,
  queenBody: 0xf2b43e,
  queenGaster: 0xd9822b,
  spider: 0x2c1f3a,
  spiderMark: 0xd7263d,
};

let gradientMap = null;
// Three-step toon ramp for cartoon shading.
function toonRamp() {
  if (!gradientMap) {
    gradientMap = new THREE.DataTexture(new Uint8Array([80, 170, 255]), 3, 1, THREE.RedFormat);
    gradientMap.minFilter = THREE.NearestFilter;
    gradientMap.magFilter = THREE.NearestFilter;
    gradientMap.needsUpdate = true;
  }
  return gradientMap;
}

const M4 = (pos, scale, quat = new THREE.Quaternion()) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...pos), quat, new THREE.Vector3(...scale));

// Bake a primitive into vertex colours; drops uv so parts can be merged.
function paint(geo, color, matrix) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(matrix);
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const ell = (c, r, color) => paint(new THREE.SphereGeometry(1, 16, 12), color, M4(c, r));

// A tapered limb that starts at the origin and ends at `to` (so it pivots at the origin).
function limb(to, r0, r1, color) {
  const v = new THREE.Vector3(...to);
  const len = v.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize());
  const geo = new THREE.CylinderGeometry(r1, r0, len, 8, 1);
  return paint(geo, color, M4([v.x / 2, v.y / 2, v.z / 2], [1, 1, 1], q));
}

const SHARED = {};

function buildShared(kind) {
  if (SHARED[kind]) return SHARED[kind];
  const queen = kind === 'queen';
  const spider = kind === 'spider';
  let parts;
  if (spider) {
    parts = [
      ell([0.7, 0.45, 0], [0.55, 0.42, 0.5], PAL.spider),
      ell([-0.25, 0.5, 0], [0.8, 0.6, 0.72], PAL.spider),
      ell([-0.25, 0.92, 0], [0.24, 0.1, 0.2], PAL.spiderMark),
      ell([1.1, 0.6, 0.12], [0.07, 0.07, 0.07], PAL.spiderMark),
      ell([1.1, 0.6, -0.12], [0.07, 0.07, 0.07], PAL.spiderMark),
      ell([1.2, 0.55, 0.04], [0.07, 0.07, 0.07], PAL.spiderMark),
      ell([1.2, 0.55, -0.04], [0.07, 0.07, 0.07], PAL.spiderMark),
    ];
  } else {
    const S = queen ? 1.3 : 1;
    const bodyCol = queen ? PAL.queenBody : PAL.body;
    const gasterCol = queen ? PAL.queenGaster : PAL.gaster;
    const gx = queen ? -1.05 : -0.6;
    parts = [
      // head with big glossy eyes and specular highlights
      ell([0.95, 0.14, 0], [0.3, 0.26, 0.27], PAL.head),
      ell([1.08, 0.2, 0.19], [0.11, 0.11, 0.1], PAL.eye),
      ell([1.08, 0.2, -0.19], [0.11, 0.11, 0.1], PAL.eye),
      ell([1.14, 0.26, 0.22], [0.035, 0.035, 0.035], PAL.white),
      ell([1.14, 0.26, -0.22], [0.035, 0.035, 0.035], PAL.white),
      // segmented thorax: pronotum, mesothorax, metathorax
      ell([0.5 * S, 0.18, 0], [0.22 * S, 0.18, 0.22], bodyCol),
      ell([0.25 * S, 0.2, 0], [0.25 * S, 0.22, 0.24], bodyCol),
      ell([0.0, 0.17, 0], [0.2 * S, 0.2, 0.2], bodyCol),
      ell([0.28 * S, 0.3, 0], [0.12 * S, 0.06, 0.12], PAL.bodyLight), // sheen on the back
      // petiole (waist) nodes
      ell([-0.2, 0.15, 0], [0.09, 0.1, 0.09], PAL.head),
      ell([-0.33, 0.14, 0], [0.08, 0.09, 0.08], PAL.head),
      // gaster: three overlapping segments with a band
      ell([gx, queen ? 0.22 : 0.13, 0], queen ? [0.6, 0.46, 0.44] : [0.3, 0.27, 0.27], gasterCol),
      ell([gx - (queen ? 0.85 : 0.3), queen ? 0.18 : 0.12, 0], queen ? [0.5, 0.38, 0.36] : [0.27, 0.23, 0.23], gasterCol),
      ell([gx - (queen ? 1.45 : 0.6), queen ? 0.12 : 0.1, 0], queen ? [0.3, 0.26, 0.26] : [0.13, 0.12, 0.12], gasterCol),
      ell([gx + 0.05, queen ? 0.2 : 0.13, 0], queen ? [0.05, 0.42, 0.42] : [0.05, 0.27, 0.25], PAL.gasterBand),
    ];
  }
  const bodyGeo = mergeGeometries(parts, false);

  // Legs: hip -> femur -> knee -> tibia. Built per (pair, side) so each side is geometrically correct.
  const pairs = spider
    ? [{ hx: 0.7, hy: 0.25, fwd: 0.25 }, { hx: 0.4, hy: 0.25, fwd: 0.05 }, { hx: 0.1, hy: 0.2, fwd: -0.15 }, { hx: -0.2, hy: 0.2, fwd: -0.35 }]
    : [{ hx: 0.45, hy: 0.12, fwd: 0.18 }, { hx: 0.2, hy: 0.1, fwd: 0.0 }, { hx: -0.05, hy: 0.1, fwd: -0.16 }];
  const legs = [];
  pairs.forEach((p, pairIdx) => {
    for (const side of [1, -1]) {
      const F = spider ? [p.fwd * 0.5, -0.05, 0.75 * side] : [p.fwd * 0.6, -0.02, 0.42 * side];
      const T = spider ? [0.2, -0.4, 0.35 * side] : [0.12, -0.2, 0.2 * side];
      legs.push({
        side, pairIdx, hip: [p.hx, p.hy, 0.14 * side], F, T,
        femur: limb(F, spider ? 0.06 : 0.035, spider ? 0.05 : 0.03, spider ? PAL.spider : PAL.leg),
        tibia: paint(new THREE.SphereGeometry(spider ? 0.06 : 0.04, 8, 6), spider ? PAL.spider : PAL.leg, M4([0, 0, 0], [1, 1, 1])),
      });
      // Tibia: knee joint sphere at origin + limb to the foot.
      const last = legs[legs.length - 1];
      last.tibia = mergeGeometries([last.tibia, limb(T, spider ? 0.05 : 0.03, spider ? 0.02 : 0.012, spider ? PAL.spider : PAL.leg)], false);
    }
  });

  // Antennae: scape + two flagellum segments, each segment pivots at its base.
  const antennae = [1, -1].map(side => ({
    side,
    scape: limb([0.15, 0.28, 0.05 * side], 0.022, 0.02, PAL.leg),
    seg1: limb([0.12, 0.22, 0.08 * side], 0.02, 0.014, PAL.leg),
    seg2: limb([0.1, 0.14, 0.04 * side], 0.014, 0.008, PAL.leg),
  }));

  // Mandibles: curved-looking pincers pointing forward from the head.
  const mandibleGeo = paint(new THREE.ConeGeometry(0.055, 0.28, 5), spider ? PAL.spider : PAL.head,
    M4([0.14, 0, 0], [1, 1, 1], new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0.15, 0).normalize())));

  const shared = {
    bodyGeo, legs, antennae, mandibleGeo,
    bodyMat: new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp() }),
    legMat: new THREE.MeshToonMaterial({ color: spider ? PAL.spider : PAL.leg, gradientMap: toonRamp() }),
    mandibleMat: new THREE.MeshToonMaterial({ color: spider ? PAL.spider : PAL.head, gradientMap: toonRamp() }),
    inkMat: new THREE.MeshBasicMaterial({ color: PAL.ink, side: THREE.BackSide }),
  };
  SHARED[kind] = shared;
  return shared;
}

// Creates an animated rig:
// { kind, root, pose, body, outline, legs[], antennae[], mandibles[], ...animation state }
export function createAntRig(kind = 'worker') {
  const sh = buildShared(kind);
  const root = new THREE.Group();
  const pose = new THREE.Group();
  root.add(pose);

  const body = new THREE.Mesh(sh.bodyGeo, sh.bodyMat);
  body.castShadow = true;
  pose.add(body);
  // Cartoon ink outline: slightly larger back-face copy.
  const outline = new THREE.Mesh(sh.bodyGeo, sh.inkMat);
  outline.scale.setScalar(1.05);
  pose.add(outline);

  const legs = sh.legs.map(def => {
    const hip = new THREE.Group();
    hip.position.set(def.hip[0], def.hip[1], def.hip[2]);
    const femur = new THREE.Mesh(def.femur, sh.legMat);
    femur.castShadow = true;
    hip.add(femur);
    const knee = new THREE.Group();
    knee.position.set(def.F[0], def.F[1], def.F[2]);
    const tibia = new THREE.Mesh(def.tibia, sh.legMat);
    tibia.castShadow = true;
    knee.add(tibia);
    hip.add(knee);
    pose.add(hip);
    return {
      holder: hip, knee, side: def.side, pairIdx: def.pairIdx,
      // Tripod gait: front-left, middle-right, rear-left swing together (phase 0); the rest at PI.
      phase: ((def.pairIdx + (def.side > 0 ? 0 : 1)) % 2) * Math.PI,
      yaw: 0, bend: 0,
    };
  });

  const antennae = sh.antennae.map(def => {
    const base = new THREE.Group();
    base.position.set(kind === 'spider' ? 0.9 : 1.0, kind === 'spider' ? 0.5 : 0.36, def.side * 0.1);
    const scape = new THREE.Mesh(def.scape, sh.legMat);
    base.add(scape);
    const j1 = new THREE.Group();
    j1.position.set(0.15, 0.28, 0.05 * def.side);
    j1.add(new THREE.Mesh(def.seg1, sh.legMat));
    const j2 = new THREE.Group();
    j2.position.set(0.12, 0.22, 0.08 * def.side);
    j2.add(new THREE.Mesh(def.seg2, sh.legMat));
    j1.add(j2);
    base.add(j1);
    pose.add(base);
    return { group: base, j1, j2, side: def.side, ang: 0, vel: 0 };
  });

  const mandibles = kind === 'spider' ? [] : [1, -1].map(side => {
    const pivot = new THREE.Group();
    pivot.position.set(1.12, 0.06, side * 0.08);
    pivot.add(new THREE.Mesh(sh.mandibleGeo, sh.mandibleMat));
    pose.add(pivot);
    return { pivot, side, open: 0 };
  });

  pose.scale.setScalar(kind === 'queen' ? 1.55 : kind === 'spider' ? 1.5 : 1);
  pose.position.y = 0.1;
  root.traverse(o => { o.userData = { kind: 'mesh' }; });

  return {
    kind, root, pose, body, outline, legs, antennae, mandibles,
    gait: Math.random() * 6.28, speedS: 0, turn: 0, lastH: 0, accel: 0, lastSpeed: 0,
    groom: 0, groomCool: 4 + Math.random() * 6, dying: 0, carryKind: null, carryMesh: null,
    x: 0, z: 0, y: 0, heading: 0, lunge: 0, pitchS: 0, rollS: 0, bodyY: 0.1, seed: Math.random() * 100,
  };
}

const damp = (cur, target, k, dt) => cur + (target - cur) * Math.min(1, dt * k);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// Animates a rig from its simulation state. `t` is seconds, `dt` the frame time.
export function animateAnt(rig, a, t, dt) {
  const spider = rig.kind === 'spider';
  const state = a.state || 'idle';
  const target = a.speed || 0;
  rig.speedS = damp(rig.speedS, target, 6, dt);          // smooth acceleration
  const moveAmt = Math.min(1, rig.speedS / 2.5);
  const moving = rig.speedS > 0.12;
  // Gait advances with ground speed so legs never slide much.
  rig.gait += rig.speedS * dt * (spider ? 2.2 : 3.6);

  // Turning: roll into the turn, and sway the body.
  const dh = wrap((a.heading ?? rig.lastH) - rig.lastH);
  rig.lastH = a.heading ?? rig.lastH;
  rig.turn = damp(rig.turn, dt > 0 ? dh / dt : 0, 8, dt);
  rig.accel = damp(rig.accel, (rig.speedS - rig.lastSpeed) / Math.max(dt, 1e-3), 6, dt);
  rig.lastSpeed = rig.speedS;

  const digging = state === 'dig' || state === 'haul_dirt';
  const carrying = !!a.carry || state === 'haul' || state === 'haul_dirt';
  const resting = state === 'rest' || state === 'eat' || state === 'heal';
  const attacking = state === 'attack' || rig.lunge > 0 || a.lunge > 0;
  const feeding = state === 'feed' || state === 'fetch';
  const tending = state === 'tend';
  const dead = !!a.dead;
  if (!dead && !spider) {
    // Grooming: occasionally wipe the head with a front leg while idle.
    if (state === 'idle' || state === 'wait') {
      rig.groomCool -= dt;
      if (rig.groomCool <= 0 && rig.groom <= 0) { rig.groom = 2.2; rig.groomCool = 9 + Math.random() * 10; }
    }
    rig.groom = Math.max(0, rig.groom - dt);
  }

  // ---- Legs ------------------------------------------------------------------
  for (const leg of rig.legs) {
    const p = rig.gait + leg.phase;
    // Swing (lift + forward sweep) when cos > 0, stance (push back on the ground) otherwise.
    const lift = Math.max(0, Math.cos(p)) ** 0.7;
    const sweep = Math.sin(p);
    let yaw = 0, bend = 0;
    if (moving && !dead) {
      yaw = sweep * 0.42 * moveAmt;
      bend = lift * 0.85 * moveAmt;
    } else {
      // Standing: legs splay slightly, joints relaxed
      bend = 0.08;
      yaw = 0;
    }
    if (resting) { bend = 0.9; yaw = leg.pairIdx === 0 ? 0.2 * leg.side : 0; }
    if (carrying) { bend = Math.max(bend, 0.35); yaw += leg.side * 0.12; }
    if (digging && leg.pairIdx === 0) { yaw = Math.sin(t * 11 + leg.side) * 0.45; bend = 0.45 + 0.4 * Math.max(0, Math.sin(t * 11 + leg.side)); }
    if (tending && leg.pairIdx === 0) { yaw = 0.25 * leg.side; bend = 0.4; }
    if (attacking && leg.pairIdx < 2) { yaw = 0.3 * (leg.side); bend = 0.5; }
    if (feeding) { yaw = 0.1 * leg.side; bend = 0.3; }
    if (a.injured && leg.pairIdx === 2 && leg.side > 0) { yaw = 0; bend = 0.02; } // limping leg stays stiff
    if (rig.groom > 0 && leg.pairIdx === 0 && leg.side > 0) {
      const wipe = Math.sin(t * 14) * 0.25;
      yaw = 0.7 + wipe;
      bend = 1.1;
    }
    if (spider) { // spider legs ripple in an alternating wave
      const w = Math.sin(rig.gait * 1.5 + leg.pairIdx * 1.3 + (leg.side > 0 ? 0 : 1.9));
      yaw = w * 0.35 * moveAmt;
      bend = Math.max(0, w) * 0.6 * moveAmt + 0.08;
    }
    if (dead) { yaw = 0; bend = 1.2 * (rig.dying || 0) + 0.1; }
    // Joint smoothing
    leg.yaw = damp(leg.yaw, yaw, 16, dt);
    leg.bend = damp(leg.bend, bend, 16, dt);
    leg.holder.rotation.y = leg.yaw;
    // Knee bend lifts the tibia; the sign depends on the side so the foot always swings up.
    leg.knee.rotation.x = -leg.side * leg.bend;
  }

  // ---- Antennae: damped spring toward a posture target -------------------------
  let antTarget = 0.25;
  let antSpeed = 3;
  if (moving) { antTarget = 0.45; antSpeed = 5; }
  if (rig.turn) antTarget += Math.min(0.3, Math.abs(rig.turn) * 0.05);
  if (a.alarm > 0 || attacking) { antTarget = 0.8; antSpeed = 14; }
  if (state === 'scout') { antTarget = 0.6; antSpeed = 9; }
  if (resting) antTarget = -0.35;
  if (rig.groom > 0) antTarget = -0.2;
  rig.antennae.forEach((an, i) => {
    const wave = Math.sin(t * antSpeed + i * 1.7 + rig.seed) * 0.18;
    const goal = antTarget + wave;
    const acc = (goal - an.ang) * 70 - an.vel * 9;
    an.vel += acc * dt;
    an.ang += an.vel * dt;
    an.group.rotation.x = an.ang;
    an.group.rotation.z = Math.sin(t * 2.3 + i * 2) * 0.12 * (1 - moveAmt * 0.6) + rig.turn * 0.02 * an.side;
    an.j1.rotation.x = -0.35 + Math.sin(t * antSpeed * 0.8 + i) * 0.2;
    an.j2.rotation.x = -0.4 + Math.cos(t * antSpeed * 0.9 + i) * 0.2;
  });

  // ---- Mandibles -------------------------------------------------------------------
  let open = 0.06;
  if (digging) open = 0.25 + 0.3 * Math.max(0, Math.sin(t * 16));           // rapid nibbling
  else if (carrying) open = 0.12 + 0.05 * Math.sin(t * 5);                   // firm grip
  else if (attacking) open = 0.55 + 0.25 * Math.sin(t * 12);                  // snapping
  else if (feeding) open = 0.2 + 0.2 * Math.sin(t * 3);                       // tapping the queen
  else if (tending) open = 0.15 + 0.1 * Math.sin(t * 4);
  else if (rig.groom > 0) open = 0.1;
  for (const m of rig.mandibles) {
    m.open = damp(m.open, open, 18, dt);
    m.pivot.rotation.y = -m.side * m.open;
  }

  // ---- Body posture ------------------------------------------------------------------
  const bob = moving ? Math.abs(Math.sin(rig.gait)) * 0.035 * moveAmt : Math.sin(t * 1.6 + rig.seed) * 0.012;
  let bodyY = 0.1 + bob;
  if (carrying) bodyY -= 0.035;
  if (resting) bodyY -= 0.08;
  if (dead) bodyY -= rig.dying * 0.14;
  rig.bodyY = damp(rig.bodyY, bodyY, 10, dt);
  rig.pose.position.y = rig.bodyY;

  let pitch = -rig.accel * 0.012 * (spider ? 0 : 1);       // lean back when braking, forward when accelerating
  pitch = Math.max(-0.15, Math.min(0.15, pitch));
  if (digging) pitch += -0.28 + Math.sin(t * 8) * 0.04;   // head down, scraping soil
  if (carrying) pitch += -0.12;
  if (tending) pitch += -0.18;
  if (feeding) pitch += 0.08 + Math.sin(t * 6) * 0.04;
  if (resting) pitch += 0.05;
  if (rig.groom > 0) pitch += -0.1;
  if (attacking) pitch += 0.1;
  rig.pitchS = damp(rig.pitchS, pitch, 8, dt);
  const roll = Math.max(-0.22, Math.min(0.22, -rig.turn * 0.05)) + (a.injured ? 0.12 : 0);
  rig.rollS = damp(rig.rollS, roll, 8, dt);
  rig.pose.rotation.z = rig.pitchS;   // pitch (nose down is negative)
  rig.pose.rotation.x = rig.rollS;

  // Lunge toward a target: a fast forward thrust.
  const lungeX = (a.lunge > 0 || rig.lunge > 0) ? 0.22 : 0;
  rig.pose.position.x = damp(rig.pose.position.x, lungeX, 18, dt);

  // Death: roll onto the side and curl the legs.
  if (dead) {
    rig.dying = Math.min(1, (rig.dying || 0) + dt * 1.4);
    rig.pose.rotation.z = rig.dying * Math.PI / 2 * 0.95;
    rig.pose.rotation.x = 0;
  }
  rig.outline.visible = !spider;
}
