// Syncs the simulation into three.js every frame. The simulation never touches meshes;
// this view only reads state, interpolates positions, and animates rigs.
import * as THREE from 'three';
import { createAntRig, animateAnt } from './antModel.js';
import { Environment, NEST_Y } from './environment.js';
import { terrainHeight, NEST, HALF } from '../sim/world.js';
import { CHAMBERS } from '../sim/colony.js';

const CHAMBER_COLORS = {
  entrance: 0x3b2a1e, queen: 0x8a5a2b, nursery: 0xf3d9a4, storage: 0xa9d18e,
  rest: 0x9ec9e8, infirmary: 0xf4a3a3, waste: 0x6f6259,
};

export class ColonyView {
  constructor(scene, colony) {
    this.scene = scene;
    this.colony = colony;
    this.env = new Environment(scene, colony.world);
    this.rigs = new Map();
    this.itemMeshes = new Map();
    this.eggMeshes = new Map();
    this.predMeshes = new Map();
    this.chamberMeshes = new Map();
    this.puddleMeshes = new Map();
    this.piles = {};
    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.1, 32), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    scene.add(this.selectionRing);
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.6, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.hoverRing.visible = false;
    scene.add(this.hoverRing);
    this.buildShared();
    this.buildNestBase();
    this.buildPuddles();
    this.fogSeen = -1;
    this.underT = 0;
  }

  buildShared() {
    this.geo = {
      berry: new THREE.SphereGeometry(0.16, 10, 8),
      fruit: new THREE.SphereGeometry(0.34, 12, 10),
      insect: new THREE.SphereGeometry(0.2, 10, 8),
      droplet: new THREE.SphereGeometry(0.12, 10, 8),
      dirt: new THREE.IcosahedronGeometry(0.12, 0),
      egg: new THREE.SphereGeometry(0.22, 12, 10),
      pile: new THREE.SphereGeometry(0.2, 8, 6),
    };
    this.mat = {
      berry: new THREE.MeshStandardMaterial({ color: 0xc2185b, roughness: 0.25, emissive: 0x2a0010, emissiveIntensity: 0.3 }),
      fruit: new THREE.MeshStandardMaterial({ color: 0xff8a1f, roughness: 0.35 }),
      insect: new THREE.MeshStandardMaterial({ color: 0x3b3a3f, roughness: 0.5 }),
      droplet: new THREE.MeshPhysicalMaterial({ color: 0x8fe0ff, roughness: 0.05, transmission: 0.5, transparent: true, opacity: 0.85 }),
      dirt: new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true }),
      egg: new THREE.MeshStandardMaterial({ color: 0xfff6e0, roughness: 0.4 }),
      sugarPile: new THREE.MeshStandardMaterial({ color: 0xe84f8a, roughness: 0.3 }),
      proteinPile: new THREE.MeshStandardMaterial({ color: 0x5b4f66, roughness: 0.5 }),
      waterPile: new THREE.MeshPhysicalMaterial({ color: 0x7fd6ff, roughness: 0.05, transparent: true, opacity: 0.8 }),
    };
    this.predatorKinds = {};
  }

  buildNestBase() {
    // Tunnel network and chamber groups hang off the entrance; they are hidden until the
    // ground turns transparent in underground view.
    this.nestGroup = new THREE.Group();
    this.scene.add(this.nestGroup);
    this.tunnelMat = new THREE.MeshStandardMaterial({ color: 0x4a3223, roughness: 1 });
  }

  buildPuddles() {
    for (const p of this.colony.world.puddles) this.addPuddle(p);
  }

  addPuddle(p) {
    const g = new THREE.Group();
    const surf = new THREE.Mesh(new THREE.CircleGeometry(1, 28),
      new THREE.MeshPhysicalMaterial({ color: 0x3fa7d6, roughness: 0.05, metalness: 0.0, clearcoat: 1, transparent: true, opacity: 0.85 }));
    surf.rotation.x = -Math.PI / 2;
    surf.receiveShadow = true;
    g.add(surf);
    g.position.set(p.x, terrainHeight(p.x, p.z) + 0.06, p.z);
    g.userData = { kind: 'puddle', id: p.id };
    surf.userData = { kind: 'puddle', id: p.id };
    this.scene.add(g);
    this.puddleMeshes.set(p.id, { g, surf, p });
  }

  // ---- Per-frame sync ----------------------------------------------------------
  sync(dt, t, underground) {
    const c = this.colony;
    const w = c.world;

    // Ground transparency for underground view
    this.underT += ((underground ? 1 : 0) - this.underT) * Math.min(1, dt * 5);
    this.env.setTerrainOpacity(1 - this.underT * 0.78);
    this.env.setSurfaceVisible(this.underT < 0.5);

    if (this.fogSeen !== w.revealCount) {
      this.env.updateFog();
      this.fogSeen = w.revealCount;
    }
    this.syncQueen(dt, t, underground);

    // Ants
    const seen = new Set();
    for (const a of c.ants.values()) {
      seen.add(a.id);
      let rig = this.rigs.get(a.id);
      if (!rig) {
        rig = createAntRig('worker');
        rig.root.userData = { kind: 'ant', id: a.id };
        rig.root.traverse(o => { o.userData = o.userData || {}; if (!o.userData.kind) o.userData.kind = 'ant'; o.userData.id = a.id; });
        this.scene.add(rig.root);
        this.rigs.set(a.id, rig);
        rig.x = a.x; rig.z = a.z; rig.heading = a.heading;
      }
      const targetY = this.groundY(a);
      rig.x += (a.x - rig.x) * Math.min(1, dt * 12);
      rig.z += (a.z - rig.z) * Math.min(1, dt * 12);
      rig.y += (targetY - rig.y) * Math.min(1, dt * 12);
      rig.root.position.set(rig.x, rig.y, rig.z);
      let dh = a.heading - rig.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      rig.heading += dh * Math.min(1, dt * 10);
      rig.root.rotation.y = -rig.heading;
      // Nest ants are underground: only visible when the ground is cut away.
      rig.root.visible = a.layer === 'surface' || this.underT > 0.2;

      this.updateCarry(rig, a);
      animateAnt(rig, a, t, dt);
    }
    for (const [id, rig] of this.rigs) {
      if (!seen.has(id)) { this.scene.remove(rig.root); this.rigs.delete(id); }
    }

    // Items (on the ground only; carried items are drawn on the carrier)
    const seenItems = new Set();
    for (const it of w.items.values()) {
      if (it.carried) continue;
      seenItems.add(it.id);
      let m = this.itemMeshes.get(it.id);
      if (!m) {
        m = this.makeItemMesh(it);
        this.scene.add(m);
        this.itemMeshes.set(it.id, m);
      }
      m.userData = { kind: 'item', id: it.id };
      m.position.set(it.x, terrainHeight(it.x, it.z) + (it.kind === 'sugar' && it.weight >= 2 ? 0.35 : 0.2), it.z);
      m.visible = it.discovered;
      m.rotation.y = it.id;
    }
    for (const [id, m] of this.itemMeshes) {
      if (!seenItems.has(id) || w.items.get(id)?.carried) { this.scene.remove(m); this.itemMeshes.delete(id); }
    }

    // Bushes: berries shown according to what remains.
    for (const b of w.bushes) {
      const v = this.env.bushViews.get(b.id);
      if (!v) continue;
      v.berries.forEach((s, i) => { s.visible = i < b.berries && b.discovered; });
      v.group.visible = b.discovered;
    }

    // Puddles
    for (const p of w.puddles) {
      const v = this.puddleMeshes.get(p.id);
      if (!v) continue;
      const k = Math.sqrt(Math.max(0.05, p.water / p.maxWater));
      v.g.scale.set(p.r * k, 1, p.r * k);
      v.g.visible = p.discovered;
    }
    for (const [id, v] of this.puddleMeshes) if (!w.puddles.find(p => p.id === id)) { this.scene.remove(v.g); this.puddleMeshes.delete(id); }

    // Eggs (brood) in the nest
    const seenEggs = new Set();
    for (const e of c.eggs) {
      seenEggs.add(e.id);
      let m = this.eggMeshes.get(e.id);
      if (!m) {
        m = new THREE.Mesh(this.geo.egg, this.mat.egg);
        m.castShadow = true;
        m.userData = { kind: 'egg', id: e.id };
        this.scene.add(m);
        this.eggMeshes.set(e.id, m);
      }
      const grow = 0.6 + 0.4 * Math.min(1, e.progress / e.hatchAt);
      m.scale.set(grow * 0.9, grow, grow * 0.9);
      m.position.set(e.x, NEST_Y + 0.22 + Math.sin(t * 3 + e.id) * 0.01, e.z);
      m.visible = underground || this.underT > 0.3;
    }
    for (const [id, m] of this.eggMeshes) if (!seenEggs.has(id)) { this.scene.remove(m); this.eggMeshes.delete(id); }

    // Predators
    const seenP = new Set();
    for (const p of c.predators) {
      seenP.add(p.id);
      let rig = this.predMeshes.get(p.id);
      if (!rig) {
        rig = createAntRig('spider');
        rig.root.traverse(o => { o.userData = { kind: 'predator', id: p.id }; });
        rig.root.userData = { kind: 'predator', id: p.id };
        rig.root.scale.setScalar(1.25);
        this.scene.add(rig.root);
        this.predMeshes.set(p.id, rig);
        rig.x = p.x; rig.z = p.z; rig.heading = 0;
      }
      rig.x += (p.x - rig.x) * Math.min(1, dt * 10);
      rig.z += (p.z - rig.z) * Math.min(1, dt * 10);
      rig.root.position.set(rig.x, terrainHeight(rig.x, rig.z), rig.z);
      rig.root.visible = true;
      animateAnt(rig, { speed: p.state === 'hunt' ? 2.4 : 1.2, state: p.state === 'hunt' ? 'attack' : 'idle', alarm: 0, lunge: p.lunge, dead: false, layer: 'surface' }, t, dt);
      rig.root.rotation.y = -Math.atan2(p.wanderZ - p.z, p.wanderX - p.x);
    }
    for (const [id, rig] of this.predMeshes) if (!seenP.has(id)) { this.scene.remove(rig.root); this.predMeshes.delete(id); }

    this.syncChambers(t, dt);
    this.syncStorage();
    this.env.updateSpoil(Math.min(c.spoil, 80));
    this.updateSelection();
  }

  // The queen is the player's character: rendered larger, with her own rig.
  syncQueen(dt, t, underground) {
    const q = this.colony.queen;
    if (!this.queenRig) {
      this.queenRig = createAntRig('queen');
      this.queenRig.root.traverse(o => { o.userData = { kind: 'queen' }; });
      this.queenRig.root.userData = { kind: 'queen' };
      this.queenRig.x = q.x; this.queenRig.z = q.z; this.queenRig.y = 0;
      this.scene.add(this.queenRig.root);
      this.queenRig.root.scale.setScalar(1.05);
    }
    const r = this.queenRig;
    const ty = q.layer === 'nest' ? NEST_Y : terrainHeight(q.x, q.z);
    r.x += (q.x - r.x) * Math.min(1, dt * 14);
    r.z += (q.z - r.z) * Math.min(1, dt * 14);
    r.y += (ty - r.y) * Math.min(1, dt * 14);
    r.root.position.set(r.x, r.y, r.z);
    let dh = q.heading - r.heading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    r.heading += dh * Math.min(1, dt * 10);
    r.root.rotation.y = -r.heading;
    r.root.visible = q.layer === 'surface' || this.underT > 0.2;
    animateAnt(r, { speed: q.moving ? 4.2 : 0, state: q.moving ? 'walk' : 'idle', alarm: 0, lunge: 0, dead: false, energy: q.energy }, t, dt);
  }

  groundY(a) {
    if (a.layer === 'nest') return NEST_Y;
    return terrainHeight(a.x, a.z);
  }

  updateCarry(rig, a) {
    const kind = a.carry ? (a.carry.kind === 'water' ? 'water' : a.carry.kind === 'dirt' ? 'dirt' : (a.carry.amount >= 4 ? 'fruit' : a.carry.kind === 'protein' ? 'insect' : 'berry')) : null;
    if (rig.carryKind === kind) return;
    if (rig.carryMesh) { rig.pose.remove(rig.carryMesh); rig.carryMesh = null; }
    rig.carryKind = kind;
    if (!kind) return;
    const geo = kind === 'water' ? this.geo.droplet : kind === 'dirt' ? this.geo.dirt : kind === 'fruit' ? this.geo.fruit : kind === 'insect' ? this.geo.insect : this.geo.berry;
    const mat = kind === 'water' ? this.mat.droplet : kind === 'dirt' ? this.mat.dirt : kind === 'fruit' ? this.mat.fruit : kind === 'insect' ? this.mat.insect : this.mat.berry;
    const m = new THREE.Mesh(geo, mat);
    m.position.set(1.36, 0.02, 0);
    m.castShadow = true;
    rig.pose.add(m);
    rig.carryMesh = m;
  }

  makeItemMesh(it) {
    const g = new THREE.Group();
    if (it.kind === 'sugar') {
      if (it.weight >= 2) {
        const f = new THREE.Mesh(this.geo.fruit, this.mat.fruit);
        f.castShadow = true;
        g.add(f);
        const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.22, 6), new THREE.MeshStandardMaterial({ color: 0x3f8a3a, side: THREE.DoubleSide }));
        leaf.rotation.x = -Math.PI / 2; leaf.position.y = 0.34;
        g.add(leaf);
      } else {
        const b = new THREE.Mesh(this.geo.berry, this.mat.berry);
        b.castShadow = true;
        g.add(b);
      }
    } else {
      // dead insect: body with six tiny legs
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), this.mat.insect);
      body.scale.set(1.6, 0.7, 1);
      body.castShadow = true;
      g.add(body);
      const legMat = new THREE.MeshStandardMaterial({ color: 0x2a2630 });
      for (let i = 0; i < 6; i++) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 4), legMat);
        leg.rotation.set(0, 0, Math.PI / 2 + (i - 2.5) * 0.4);
        leg.position.set((i % 3 - 1) * 0.2, -0.1, (i < 3 ? 1 : -1) * 0.22);
        g.add(leg);
      }
    }
    g.userData = { kind: 'item', id: it.id };
    g.traverse(o => { o.userData = { kind: 'item', id: it.id }; });
    return g;
  }

  syncChambers(t, dt) {
    const c = this.colony;
    const seen = new Set();
    for (const ch of c.chambers) {
      seen.add(ch.id);
      let v = this.chamberMeshes.get(ch.id);
      if (!v) {
        const g = new THREE.Group();
        const spec = CHAMBERS[ch.type];
        const color = CHAMBER_COLORS[ch.type] ?? 0x888888;
        const cav = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshStandardMaterial({ color, roughness: 0.9, emissive: color, emissiveIntensity: 0.12 }));
        cav.scale.set(ch.size, ch.size * 0.45, ch.size);
        cav.position.set(ch.x, NEST_Y, ch.z);
        cav.userData = { kind: 'chamber', id: ch.id };
        cav.receiveShadow = true;
        g.add(cav);
        // tunnel from entrance
        const tunnel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1, 8), this.tunnelMat);
        const dir = new THREE.Vector3(ch.x - NEST.x, 0, ch.z - NEST.z);
        const len = Math.max(0.1, dir.length());
        tunnel.scale.set(1, len, 1);
        tunnel.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        tunnel.position.set((ch.x + NEST.x) / 2, NEST_Y, (ch.z + NEST.z) / 2);
        tunnel.userData = { kind: 'chamber', id: ch.id };
        g.add(tunnel);
        // Blueprint ring on the surface marks where diggers are working
        const ring = new THREE.Mesh(new THREE.RingGeometry(ch.size * 0.9, ch.size * 1.05, 28), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(ch.x, terrainHeight(ch.x, ch.z) + 0.1, ch.z);
        ring.userData = { kind: 'chamber', id: ch.id };
        g.add(ring);
        this.nestGroup.add(g);
        v = { g, cav, tunnel, ring, color, spec, ch };
        this.chamberMeshes.set(ch.id, v);
      }
      const k = ch.status === 'done' ? 1 : Math.max(0.05, ch.progress);
      v.cav.scale.set(ch.size * k, ch.size * 0.45 * k + 0.05, ch.size * k);
      v.ring.visible = ch.status !== 'done';
      v.ring.material.opacity = ch.status === 'planned' ? 0.45 : 0.85;
      v.cav.material.opacity = ch.status === 'done' ? 1 : 0.55;
      v.cav.material.transparent = ch.status !== 'done';
      v.tunnel.visible = ch.status !== 'planned';
    }
    for (const [id, v] of this.chamberMeshes) {
      if (!seen.has(id)) { this.nestGroup.remove(v.g); this.chamberMeshes.delete(id); }
    }
  }

  // Piles of stored food inside storage (and queen/pantry) chambers. Count is the real stock.
  syncStorage() {
    const c = this.colony;
    const stores = c.chambers.filter(ch => ch.type === 'storage' && ch.status === 'done');
    const pantry = c.chambers.find(ch => ch.type === 'queen');
    const places = stores.length ? stores : [pantry];
    const kinds = [['sugar', this.geo.pile, this.mat.sugarPile], ['protein', this.geo.insect, this.mat.proteinPile], ['water', this.geo.droplet, this.mat.waterPile]];
    for (const [kind, geo, mat] of kinds) {
      for (let i = 0; i < places.length; i++) {
        const key = `${kind}-${places[i].id}`;
        const n = Math.max(0, Math.round(c.storage[kind] / places.length));
        let g = this.piles[key];
        if (!g) { g = new THREE.Group(); g.position.set(places[i].x, NEST_Y + 0.1, places[i].z); this.nestGroup.add(g); this.piles[key] = g; }
        this.setPileCount(g, Math.min(n, 40), geo, mat, kind === 'water' ? 0.9 : 1);
      }
    }
    for (const key of Object.keys(this.piles)) {
      const id = Number(key.split('-')[1]);
      if (!places.find(p => p.id === id)) { this.nestGroup.remove(this.piles[key]); delete this.piles[key]; }
    }
  }

  setPileCount(g, n, geo, mat, scale) {
    while (g.children.length > n) g.remove(g.children[g.children.length - 1]);
    for (let i = g.children.length; i < n; i++) {
      const m = new THREE.Mesh(geo, mat);
      const a = i * 2.4, r = 0.4 + Math.sqrt(i) * 0.35;
      m.position.set(Math.cos(a) * r, (i % 3) * 0.12, Math.sin(a) * r);
      m.scale.setScalar(scale);
      m.castShadow = true;
      g.add(m);
    }
  }

  updateSelection() {
    const sel = this.selected;
    this.selectionRing.visible = false;
    if (!sel) return;
    if (sel.kind === 'ant') {
      const rig = this.rigs.get(sel.id);
      if (rig) { this.selectionRing.visible = true; this.selectionRing.position.set(rig.x, rig.y + 0.05, rig.z); this.selectionRing.scale.setScalar(rig.root.userData.big ? 2.2 : 1.4); }
    } else if (sel.kind === 'predator') {
      const rig = this.predMeshes.get(sel.id);
      if (rig) { this.selectionRing.visible = true; this.selectionRing.position.set(rig.x, terrainHeight(rig.x, rig.z) + 0.05, rig.z); this.selectionRing.scale.setScalar(2.2); }
    } else if (sel.kind === 'chamber') {
      const ch = this.colony.chambers.find(x => x.id === sel.id);
      if (ch) { this.selectionRing.visible = true; this.selectionRing.position.set(ch.x, terrainHeight(ch.x, ch.z) + 0.1, ch.z); this.selectionRing.scale.setScalar(ch.size * 1.15); }
    } else if (sel.kind === 'item') {
      const it = this.colony.world.items.get(sel.id);
      if (it) { this.selectionRing.visible = true; this.selectionRing.position.set(it.x, terrainHeight(it.x, it.z) + 0.05, it.z); this.selectionRing.scale.setScalar(1.2); }
    } else if (sel.kind === 'puddle') {
      const v = this.puddleMeshes.get(sel.id);
      if (v) { this.selectionRing.visible = true; this.selectionRing.position.set(v.p.x, terrainHeight(v.p.x, v.p.z) + 0.1, v.p.z); this.selectionRing.scale.setScalar(v.p.r * 1.1); }
    }
  }

  // Returns {kind,id} of whatever is under the mouse, or ground coords.
  pick(raycaster) {
    const objs = [];
    const hits = raycaster.intersectObjects(this.scene.children, true);
    for (const h of hits) {
      if (h.object === this.selectionRing || h.object === this.hoverRing) continue;
      let o = h.object;
      while (o) {
        if (o.userData && o.userData.kind && o.userData.kind !== 'mesh') {
          if (o.userData.kind === 'ground' || o.userData.kind === 'entrance') { objs.push({ kind: o.userData.kind, point: h.point }); break; }
          objs.push({ kind: o.userData.kind, id: o.userData.id, point: h.point });
          return objs[0];
        }
        o = o.parent;
      }
    }
    return objs[0] || null;
  }

  setSelection(sel) { this.selected = sel; }
}
