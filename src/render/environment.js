// Builds the static forest: terrain with fog-of-war tinting, grass, trees, roots, rocks,
// flowers, mushrooms, leaves, sticks, and the nest entrance. Dynamic things (bushes berries,
// puddles) are updated by the view.
import * as THREE from 'three';
import { HALF, FOG_N, FOG_CELL, terrainHeight, NEST } from '../sim/world.js';

// Deterministic PRNG for decoration so the forest looks identical on every load.
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

export const NEST_Y = -2.6; // height of the underground layer

export class Environment {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.surfaceProps = new THREE.Group(); // hidden in underground view
    this.group.add(this.surfaceProps);
    this.rand = rnd(1234);
    this.buildTerrain();
    this.buildGrass();
    this.buildTrees();
    this.buildRocksAndRoots();
    this.buildFlora();
    this.buildNestEntrance();
    this.fogVersion = -1;
  }

  buildTerrain() {
    const seg = 160;
    const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const grass = new THREE.Color(0x5e9a3a), grassDark = new THREE.Color(0x3d7330), soil = new THREE.Color(0x7a5a36), bare = new THREE.Color(0x9a7447);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrainHeight(x, z);
      pos.setY(i, h);
      const n = Math.sin(x * 0.21) * Math.cos(z * 0.17) * 0.5 + Math.sin((x - z) * 0.09) * 0.5;
      tmp.copy(grass).lerp(grassDark, Math.max(0, Math.min(1, 0.5 + n * 0.5)));
      const dn = Math.hypot(x - NEST.x, z - NEST.z);
      if (dn < 6) tmp.copy(bare);
      else if (dn < 9) tmp.lerp(soil, (9 - dn) / 3);
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    this.terrainGeo = geo;
    this.terrainBase = col.slice();
    this.terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, transparent: true, opacity: 1 });
    this.terrain = new THREE.Mesh(geo, this.terrainMat);
    this.terrain.receiveShadow = true;
    this.terrain.userData = { kind: 'ground' };
    this.group.add(this.terrain);
  }

  // Tints unexplored terrain darker. Called when fog changes.
  updateFog() {
    const v = this.world.fog;
    const pos = this.terrainGeo.attributes.position;
    const col = this.terrainGeo.attributes.color;
    const fogCol = new THREE.Color(0x2b3a4a);
    const f = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const idx = this.world.cellIndex(x, z);
      const known = idx < 0 ? 1 : v[idx];
      const r = this.terrainBase[i * 3], g = this.terrainBase[i * 3 + 1], b = this.terrainBase[i * 3 + 2];
      f.setRGB(r, g, b);
      if (!known) f.lerp(fogCol, 0.72);
      col.setXYZ(i, f.r, f.g, f.b);
    }
    col.needsUpdate = true;
  }

  buildGrass() {
    const count = 14000;
    const geo = new THREE.ConeGeometry(0.06, 1, 3, 1);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    const im = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const c = new THREE.Color();
    let n = 0;
    while (n < count) {
      const x = (this.rand() * 2 - 1) * (HALF - 1), z = (this.rand() * 2 - 1) * (HALF - 1);
      if (Math.hypot(x - NEST.x, z - NEST.z) < 7) continue;
      const h = 0.5 + this.rand() * 0.9;
      q.setFromEuler(new THREE.Euler(this.rand() * 0.3 - 0.15, this.rand() * Math.PI * 2, this.rand() * 0.3 - 0.15));
      s.set(1, h, 1);
      p.set(x, terrainHeight(x, z) - 0.05, z);
      m.compose(p, q, s);
      im.setMatrixAt(n, m);
      c.setHSL(0.22 + this.rand() * 0.06, 0.5 + this.rand() * 0.2, 0.28 + this.rand() * 0.14);
      im.setColorAt(n, c);
      n++;
    }
    im.instanceMatrix.needsUpdate = true;
    im.instanceColor.needsUpdate = true;
    this.surfaceProps.add(im);
  }

  buildTrees() {
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9, flatShading: true });
    const leafMats = [0x3f8a3a, 0x4fa04a, 0x2f7a3a, 0x7fb84a].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, flatShading: true }));
    for (const t of this.world.trees) {
      const g = new THREE.Group();
      g.position.set(t.x, terrainHeight(t.x, t.z), t.z);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(t.r * 0.72, t.r * 0.95, 24, 9, 4), barkMat);
      trunk.position.y = 12;
      trunk.castShadow = true;
      g.add(trunk);
      // Exposed roots flaring out at the base
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2 + this.rand();
        const root = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.8, t.r * 1.8, 6), barkMat);
        root.position.set(Math.cos(a) * t.r * 1.2, 0.3, Math.sin(a) * t.r * 1.2);
        root.rotation.set(Math.PI / 2 - 0.3, 0, -a);
        root.castShadow = true;
        g.add(root);
      }
      // Canopy: clusters of leafy icosahedrons high above the ant's eye level
      for (let i = 0; i < 7; i++) {
        const r = t.r * (1.3 + this.rand() * 0.7);
        const cl = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), leafMats[i % leafMats.length]);
        cl.position.set((this.rand() - 0.5) * t.r * 3, 22 + this.rand() * 9, (this.rand() - 0.5) * t.r * 3);
        cl.castShadow = true;
        g.add(cl);
      }
      this.group.add(g);
    }
  }

  buildRocksAndRoots() {
    const rockMats = [0x8a8f96, 0x7b8088, 0x9ba0a6].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));
    const rootMat = new THREE.MeshStandardMaterial({ color: 0x5a3d26, roughness: 0.95, flatShading: true });
    for (const o of this.world.obstacles) {
      if (o.kind === 'rock') {
        const geo = new THREE.DodecahedronGeometry(o.r, 0);
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.85 + this.rand() * 0.3), p.getY(i) * (0.6 + this.rand() * 0.2), p.getZ(i) * (0.85 + this.rand() * 0.3));
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, rockMats[Math.floor(this.rand() * rockMats.length)]);
        m.position.set(o.x, terrainHeight(o.x, o.z) + o.r * 0.25, o.z);
        m.rotation.set(this.rand() * 3, this.rand() * 3, this.rand() * 3);
        m.castShadow = true; m.receiveShadow = true;
        m.userData = { kind: 'rock', id: o.id };
        this.group.add(m);
      } else if (o.kind === 'root') {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(o.r * 0.6, o.r, o.r * 4, 7), rootMat);
        m.position.set(o.x, terrainHeight(o.x, o.z) + o.r * 0.4, o.z);
        m.rotation.set(Math.PI / 2, 0, this.rand() * Math.PI);
        m.castShadow = true;
        this.group.add(m);
      }
    }
  }

  // Bushes: a leafy mound with berry spheres. The view refreshes berry count each frame.
  buildBushes() {
    this.bushViews = new Map();
    const leaf = new THREE.MeshStandardMaterial({ color: 0x3b8a3c, roughness: 0.7, flatShading: true });
    const berry = new THREE.MeshStandardMaterial({ color: 0xd81b60, roughness: 0.3, emissive: 0x330010, emissiveIntensity: 0.2 });
    for (const b of this.world.bushes) {
      const g = new THREE.Group();
      g.position.set(b.x, terrainHeight(b.x, b.z), b.z);
      const mound = new THREE.Mesh(new THREE.IcosahedronGeometry(b.r * 1.2, 0), leaf);
      mound.position.y = b.r * 0.8;
      mound.scale.y = 0.8;
      mound.castShadow = true;
      g.add(mound);
      const berries = [];
      for (let i = 0; i < 6; i++) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), berry);
        const a = i / 6 * Math.PI * 2;
        s.position.set(Math.cos(a) * b.r * 0.9, b.r * 1.2 + (i % 2) * 0.3, Math.sin(a) * b.r * 0.9);
        s.userData = { kind: 'bush', id: b.id };
        g.add(s);
        berries.push(s);
      }
      g.userData = { kind: 'bush', id: b.id };
      this.group.add(g);
      this.bushViews.set(b.id, { group: g, berries });
    }
  }

  buildFlora() {
    const flowerCols = [0xf472b6, 0xfacc15, 0xffffff, 0xa78bfa, 0xfb923c];
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x2f6b2b, roughness: 0.8 });
    for (let i = 0; i < 90; i++) {
      const x = (this.rand() * 2 - 1) * (HALF - 3), z = (this.rand() * 2 - 1) * (HALF - 3);
      if (Math.hypot(x - NEST.x, z - NEST.z) < 8) continue;
      const g = new THREE.Group();
      g.position.set(x, terrainHeight(x, z), z);
      const h = 0.8 + this.rand() * 0.9;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, h, 5), stemMat);
      stem.position.y = h / 2;
      g.add(stem);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22 + this.rand() * 0.1, 8, 6), new THREE.MeshStandardMaterial({ color: flowerCols[i % flowerCols.length], roughness: 0.6 }));
      head.position.y = h + 0.1;
      g.add(head);
      this.surfaceProps.add(g);
    }
    // Mushrooms
    for (let i = 0; i < 28; i++) {
      const x = (this.rand() * 2 - 1) * (HALF - 3), z = (this.rand() * 2 - 1) * (HALF - 3);
      if (Math.hypot(x - NEST.x, z - NEST.z) < 9) continue;
      const g = new THREE.Group();
      g.position.set(x, terrainHeight(x, z), z);
      const s = 0.8 + this.rand() * 1.4;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08 * s, 0.1 * s, 0.7 * s, 7), new THREE.MeshStandardMaterial({ color: 0xf4eedb, roughness: 0.8 }));
      stem.position.y = 0.35 * s;
      g.add(stem);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.35 * s, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: i % 3 ? 0xd9482b : 0xc9a06a, roughness: 0.55 }));
      cap.position.y = 0.7 * s;
      cap.castShadow = true;
      g.add(cap);
      this.surfaceProps.add(g);
    }
    // Fallen leaves
    const leafMat = [0xb5651d, 0xd9a13b, 0x8a4b1f].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, side: THREE.DoubleSide }));
    for (let i = 0; i < 60; i++) {
      const x = (this.rand() * 2 - 1) * (HALF - 3), z = (this.rand() * 2 - 1) * (HALF - 3);
      if (Math.hypot(x - NEST.x, z - NEST.z) < 8) continue;
      const leaf = new THREE.Mesh(new THREE.CircleGeometry(1.4 + this.rand() * 0.8, 6), leafMat[i % 3]);
      leaf.rotation.set(-Math.PI / 2 + 0.05, this.rand() * 6, 0);
      leaf.position.set(x, terrainHeight(x, z) + 0.05, z);
      leaf.receiveShadow = true;
      this.surfaceProps.add(leaf);
    }
    // Sticks and pebbles
    const stickMat = new THREE.MeshStandardMaterial({ color: 0x6d4c2e, roughness: 0.9 });
    const pebbleMat = new THREE.MeshStandardMaterial({ color: 0xa9a196, roughness: 0.85, flatShading: true });
    for (let i = 0; i < 40; i++) {
      const x = (this.rand() * 2 - 1) * (HALF - 3), z = (this.rand() * 2 - 1) * (HALF - 3);
      if (Math.hypot(x - NEST.x, z - NEST.z) < 8) continue;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3 + this.rand() * 3, 5), stickMat);
      st.rotation.set(Math.PI / 2, 0, this.rand() * Math.PI);
      st.position.set(x, terrainHeight(x, z) + 0.08, z);
      st.castShadow = true;
      this.surfaceProps.add(st);
      const pb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22 + this.rand() * 0.2, 0), pebbleMat);
      pb.position.set(x + 1.5, terrainHeight(x + 1.5, z) + 0.1, z - 1);
      pb.castShadow = true;
      this.surfaceProps.add(pb);
    }
    this.buildBushes();
  }

  buildNestEntrance() {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.35, 8, 20), new THREE.MeshStandardMaterial({ color: 0x8c5e36, roughness: 0.95 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.set(NEST.x, 0.25, NEST.z);
    rim.castShadow = true;
    this.group.add(rim);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(1.1, 20), new THREE.MeshBasicMaterial({ color: 0x0b0604 }));
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(NEST.x, 0.22, NEST.z);
    hole.userData = { kind: 'entrance' };
    this.group.add(hole);
    this.entrance = hole;
    // Spoil pile grows with the dirt the diggers haul out (see updateSpoil).
    this.spoilGroup = new THREE.Group();
    this.spoilGroup.position.set(NEST.x, 0, NEST.z);
    this.group.add(this.spoilGroup);
    this.spoilCount = -1;
    this.spoilMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    this.spoilGeo = new THREE.IcosahedronGeometry(0.22, 0);
  }

  updateSpoil(count) {
    if (count === this.spoilCount) return;
    this.spoilCount = count;
    while (this.spoilGroup.children.length > count) this.spoilGroup.remove(this.spoilGroup.children[this.spoilGroup.children.length - 1]);
    for (let i = this.spoilGroup.children.length; i < count; i++) {
      const m = new THREE.Mesh(this.spoilGeo, this.spoilMat);
      const a = i * 2.39996, r = 2.2 + Math.sqrt(i) * 0.25;
      m.position.set(Math.cos(a) * r, 0.15 + (i % 5) * 0.06, Math.sin(a) * r);
      m.rotation.set(i, i * 0.5, 0);
      m.castShadow = true;
      this.spoilGroup.add(m);
    }
  }

  setSurfaceVisible(v) { this.surfaceProps.visible = v; }
  setTerrainOpacity(o) {
    this.terrainMat.opacity = o;
    this.terrainMat.transparent = o < 1;
    this.terrainMat.depthWrite = o >= 1;
  }
}
