// Camera rig: third-person queen camera, free observer camera, and follow-an-ant camera.
import * as THREE from 'three';
import { terrainHeight } from '../sim/world.js';

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.target = new THREE.Vector3(0, 0, 0);
    this.yaw = 0.4;      // horizontal angle around the target
    this.pitch = 0.6;    // angle above the horizon
    this.dist = 14;
    this.observer = false; // false = queen camera; true = free observer
    this.followId = null;  // ant/predator id to follow
    this.followKind = null;
  }

  // Forward and right vectors on the ground plane, relative to where the camera looks.
  forward() { return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  right() { return new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)); }

  rotate(dYaw, dPitch) {
    this.yaw += dYaw;
    this.pitch = Math.min(1.35, Math.max(0.12, this.pitch + dPitch));
  }

  zoom(k) { this.dist = Math.min(90, Math.max(3, this.dist * k)); }

  setObserver(on) { this.observer = on; if (on) this.followId = null; }

  focus(x, y, z) { this.observer = true; this.followId = null; this.target.set(x, y, z); }

  follow(kind, id) { this.followKind = kind; this.followId = id; this.observer = true; }

  stopFollow() { this.followId = null; }

  // desired: queen position (used when not in observer mode); followPos: current position of followed unit.
  update(dt, desired, followPos) {
    if (!this.observer) {
      this.target.lerp(desired, Math.min(1, dt * 8));
    } else if (followPos) {
      this.target.lerp(followPos, Math.min(1, dt * 6));
    }
    const cp = Math.cos(this.pitch);
    const off = new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp).multiplyScalar(this.dist);
    const pos = this.target.clone().add(off);
    const ground = terrainHeight(pos.x, pos.z);
    if (pos.y < ground + 1.2) pos.y = ground + 1.2;
    this.camera.position.lerp(pos, Math.min(1, dt * 10));
    this.camera.lookAt(this.target.x, this.target.y + 0.6, this.target.z);
  }
}
