import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

/**
 * Interactive 3D Wii U Pro Controller rendered with Three.js.
 * Supports raycast click & hover on all controller components, live stick/button
 * telemetry animation, and automatic fallback if WebGL is unavailable.
 */
export class Controller3D {
  constructor(container, { onSelect, onHover, onWebGLUnavailable }) {
    this.container = container;
    this.onSelect = onSelect;
    this.onHover = onHover;
    this.onWebGLUnavailable = onWebGLUnavailable;

    this.hotspots = [];
    this.hotspotMap = new Map();
    this.selectedId = null;
    this.hoveredId = null;
    this.telemetry = { lx: 0, ly: 0, rx: 0, ry: 0, btns: [] };
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this._init();
  }

  _init() {
    const width = this.container.clientWidth || 720;
    const height = this.container.clientHeight || 420;

    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch (_err) {
      if (this.onWebGLUnavailable) this.onWebGLUnavailable();
      return;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    this.camera.position.set(0, 3.6, 4.7);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 8.0;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.target.set(0, 0.1, 0);

    this._setupLighting();
    this._buildController();
    this._setupInteraction();

    this._resizeObserver = new ResizeObserver(() => this._onResize());
    this._resizeObserver.observe(this.container);

    this._animate();
  }

  _setupLighting() {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0b0d11, 0.65);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3.2, 6.5, 4.2);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 16;
    const d = 4.2;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0006;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x8ab4ff, 0.75);
    fill.position.set(-4.5, 2.5, 2.5);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xa3e635, 0.65);
    rim.position.set(0, 2.5, -5.0);
    this.scene.add(rim);

    // Subtle matte studio floor for grounding shadows
    const floorGeo = new THREE.PlaneGeometry(18, 18);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.38 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.82;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  _buildController() {
    this.root = new THREE.Group();
    this.scene.add(this.root);

    // Materials
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x161922,
      roughness: 0.24,
      metalness: 0.18,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x10131a,
      roughness: 0.62,
      metalness: 0.08,
    });
    const wellMat = new THREE.MeshStandardMaterial({
      color: 0x0a0c11,
      roughness: 0.7,
      metalness: 0.1,
    });

    // Main sculpted body silhouette using ExtrudeGeometry
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-1.35, 0.88);
    bodyShape.quadraticCurveTo(0, 1.02, 1.35, 0.88);
    bodyShape.bezierCurveTo(2.05, 0.82, 2.38, 0.35, 2.48, -0.35);
    bodyShape.bezierCurveTo(2.62, -1.15, 2.28, -1.56, 1.82, -1.54);
    bodyShape.bezierCurveTo(1.42, -1.52, 1.25, -1.05, 1.02, -0.78);
    bodyShape.quadraticCurveTo(0.65, -0.62, 0, -0.62);
    bodyShape.quadraticCurveTo(-0.65, -0.62, -1.02, -0.78);
    bodyShape.bezierCurveTo(-1.25, -1.05, -1.42, -1.52, -1.82, -1.54);
    bodyShape.bezierCurveTo(-2.28, -1.56, -2.62, -1.15, -2.48, -0.35);
    bodyShape.bezierCurveTo(-2.38, 0.35, -2.05, 0.82, -1.35, 0.88);

    const extrudeSettings = {
      depth: 0.34,
      bevelEnabled: true,
      bevelSegments: 6,
      steps: 1,
      bevelSize: 0.14,
      bevelThickness: 0.16,
    };
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, extrudeSettings);
    bodyGeo.rotateX(-Math.PI / 2);
    bodyGeo.translate(0, -0.14, 0.12);

    const bodyMesh = new THREE.Mesh(bodyGeo, shellMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.root.add(bodyMesh);

    // Subtle center recessed faceplate
    const plateGeo = new THREE.BoxGeometry(1.45, 0.04, 0.92);
    const plate = new THREE.Mesh(plateGeo, gripMat);
    plate.position.set(0, 0.35, -0.04);
    plate.receiveShadow = true;
    this.root.add(plate);

    // Analog Stick Wells
    this._createWell(-1.42, 0.35, -0.26, 0.42, wellMat);
    this._createWell(1.42, 0.35, -0.26, 0.42, wellMat);

    // Left Stick Pivot (for live WASD animation) + L3 hotspot
    this.leftStickPivot = new THREE.Group();
    this.leftStickPivot.position.set(-1.42, 0.36, -0.26);
    this.root.add(this.leftStickPivot);
    this._buildStick(this.leftStickPivot, 'buttons', 'l3', 'L3');

    // Right Stick Pivot (for live Mouse Camera animation) + R3 hotspot
    this.rightStickPivot = new THREE.Group();
    this.rightStickPivot.position.set(1.42, 0.36, -0.26);
    this.root.add(this.rightStickPivot);
    this._buildStick(this.rightStickPivot, 'buttons', 'r3', 'R3');

    // D-Pad (Left lower)
    this._buildDpad(-0.74, 0.37, 0.25);

    // Face Buttons A, B, X, Y (Right lower)
    const faceBaseX = 0.78;
    const faceBaseZ = 0.24;
    this._addButtonMesh('buttons', 'x', 'X', new THREE.CylinderGeometry(0.145, 0.155, 0.11, 28), [faceBaseX, 0.39, faceBaseZ - 0.28], 0x262c3a);
    this._addButtonMesh('buttons', 'y', 'Y', new THREE.CylinderGeometry(0.145, 0.155, 0.11, 28), [faceBaseX - 0.28, 0.39, faceBaseZ], 0x262c3a);
    this._addButtonMesh('buttons', 'a', 'A', new THREE.CylinderGeometry(0.145, 0.155, 0.11, 28), [faceBaseX + 0.28, 0.39, faceBaseZ], 0x262c3a);
    this._addButtonMesh('buttons', 'b', 'B', new THREE.CylinderGeometry(0.145, 0.155, 0.11, 28), [faceBaseX, 0.39, faceBaseZ + 0.28], 0x262c3a);

    // Center Buttons: Minus (-), Home, Plus (+)
    this._addButtonMesh('buttons', 'minus', 'Minus (-)', new THREE.CylinderGeometry(0.085, 0.09, 0.07, 24), [-0.38, 0.38, -0.08], 0x242938);
    this._addButtonMesh('buttons', 'home', 'Home', new THREE.CylinderGeometry(0.11, 0.115, 0.07, 28), [0, 0.38, -0.08], 0x1e293b);
    this._addButtonMesh('buttons', 'plus', 'Plus (+)', new THREE.CylinderGeometry(0.085, 0.09, 0.07, 24), [0.38, 0.38, -0.08], 0x242938);

    // Shoulder Bumpers (L / R)
    this._addButtonMesh('buttons', 'l', 'L Bumper', new THREE.BoxGeometry(0.86, 0.14, 0.26), [-1.36, 0.25, -0.96], 0x222838, [0, 0.12, 0]);
    this._addButtonMesh('buttons', 'r', 'R Bumper', new THREE.BoxGeometry(0.86, 0.14, 0.26), [1.36, 0.25, -0.96], 0x222838, [0, -0.12, 0]);

    // Back Triggers (ZL / ZR)
    this._addButtonMesh('buttons', 'zl', 'ZL Trigger', new THREE.BoxGeometry(0.74, 0.20, 0.30), [-1.38, 0.02, -1.04], 0x1c2130, [0.32, 0.12, 0]);
    this._addButtonMesh('buttons', 'zr', 'ZR Trigger', new THREE.BoxGeometry(0.74, 0.20, 0.30), [1.38, 0.02, -1.04], 0x1c2130, [0.32, -0.12, 0]);

    // Subtle status LED strip on top edge
    const ledGeo = new THREE.BoxGeometry(0.55, 0.025, 0.03);
    this.ledMat = new THREE.MeshStandardMaterial({
      color: 0xa3e635,
      emissive: 0xa3e635,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    });
    const led = new THREE.Mesh(ledGeo, this.ledMat);
    led.position.set(0, 0.33, -0.84);
    this.root.add(led);
  }

  _createWell(x, y, z, radius, mat) {
    const geo = new THREE.CylinderGeometry(radius, radius * 0.92, 0.05, 32);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    this.root.add(mesh);
  }

  _buildStick(parent, group, key, label) {
    const stemGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.22, 24);
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x12151d, roughness: 0.5 });
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.y = 0.08;
    stem.castShadow = true;
    parent.add(stem);

    const capGeo = new THREE.CylinderGeometry(0.29, 0.26, 0.09, 32);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x202634,
      roughness: 0.72,
      metalness: 0.08,
    });
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.y = 0.21;
    cap.castShadow = true;
    cap.receiveShadow = true;
    parent.add(cap);

    this._registerHotspot(cap, group, key, label, 0x202634);
  }

  _buildDpad(cx, cy, cz) {
    const centerGeo = new THREE.BoxGeometry(0.20, 0.09, 0.20);
    const centerMat = new THREE.MeshStandardMaterial({ color: 0x1d2230, roughness: 0.45 });
    const center = new THREE.Mesh(centerGeo, centerMat);
    center.position.set(cx, cy, cz);
    this.root.add(center);

    const arm = 0.22;
    this._addButtonMesh('buttons', 'dpad_up', 'D-Pad Up', new THREE.BoxGeometry(0.20, 0.10, arm), [cx, cy + 0.01, cz - arm], 0x222838);
    this._addButtonMesh('buttons', 'dpad_down', 'D-Pad Down', new THREE.BoxGeometry(0.20, 0.10, arm), [cx, cy + 0.01, cz + arm], 0x222838);
    this._addButtonMesh('buttons', 'dpad_left', 'D-Pad Left', new THREE.BoxGeometry(arm, 0.10, 0.20), [cx - arm, cy + 0.01, cz], 0x222838);
    this._addButtonMesh('buttons', 'dpad_right', 'D-Pad Right', new THREE.BoxGeometry(arm, 0.10, 0.20), [cx + arm, cy + 0.01, cz], 0x222838);
  }

  _addButtonMesh(group, key, label, geometry, pos, baseHex, rot = null) {
    const mat = new THREE.MeshStandardMaterial({
      color: baseHex,
      roughness: 0.35,
      metalness: 0.15,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.root.add(mesh);

    this._registerHotspot(mesh, group, key, label, baseHex);
  }

  _registerHotspot(mesh, group, key, label, baseHex) {
    const id = `${group}.${key}`;
    mesh.userData = { id, group, key, label, baseHex, baseY: mesh.position.y };
    this.hotspots.push(mesh);
    this.hotspotMap.set(id, mesh);
  }

  _setupInteraction() {
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    let downPos = null;

    const dom = this.renderer.domElement;

    dom.addEventListener('pointermove', (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.hotspots, false);
      const hitId = hits.length > 0 ? hits[0].object.userData.id : null;

      if (hitId !== this.hoveredId) {
        this.hoveredId = hitId;
        dom.style.cursor = hitId ? 'pointer' : 'grab';
        this._refreshMaterials();
        if (this.onHover) {
          this.onHover(hitId ? hits[0].object.userData : null);
        }
      }
    });

    dom.addEventListener('pointerdown', (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });

    dom.addEventListener('pointerup', (e) => {
      if (!downPos) return;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      downPos = null;
      if (moved > 5) return; // Ignore orbit drag

      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.hotspots, false);

      if (hits.length > 0 && this.onSelect) {
        const data = hits[0].object.userData;
        this.setSelected(data.id);
        this.onSelect(data);
      }
    });
  }

  setSelected(id) {
    this.selectedId = id;
    this._refreshMaterials();
  }

  setHovered(id) {
    this.hoveredId = id;
    this._refreshMaterials();
  }

  updateTelemetry(telem, bridgeRunning, mouseLocked) {
    this.telemetry = telem || { lx: 0, ly: 0, rx: 0, ry: 0, btns: [] };
    if (this.ledMat) {
      if (!bridgeRunning) {
        this.ledMat.color.setHex(0x3f475c);
        this.ledMat.emissive.setHex(0x000000);
        this.ledMat.emissiveIntensity = 0;
      } else if (mouseLocked) {
        this.ledMat.color.setHex(0xa3e635);
        this.ledMat.emissive.setHex(0xa3e635);
        this.ledMat.emissiveIntensity = 1.6;
      } else {
        this.ledMat.color.setHex(0x38bdf8);
        this.ledMat.emissive.setHex(0x38bdf8);
        this.ledMat.emissiveIntensity = 0.8;
      }
    }
    this._refreshMaterials();
  }

  resetView() {
    if (!this.camera || !this.controls) return;
    this.camera.position.set(0, 3.6, 4.7);
    this.controls.target.set(0, 0.1, 0);
    this.controls.update();
  }

  _refreshMaterials() {
    const activeSet = new Set((this.telemetry.btns || []).map((b) => `buttons.${b}`));
    for (const mesh of this.hotspots) {
      const { id, baseHex, baseY } = mesh.userData;
      const isSelected = id === this.selectedId;
      const isHovered = id === this.hoveredId;
      const isPressed = activeSet.has(id);

      mesh.position.y = isPressed ? baseY - 0.025 : baseY;

      if (isSelected) {
        mesh.material.color.setHex(0xa3e635);
        mesh.material.emissive.setHex(0xa3e635);
        mesh.material.emissiveIntensity = 0.55;
      } else if (isPressed) {
        mesh.material.color.setHex(0xbef264);
        mesh.material.emissive.setHex(0x84cc16);
        mesh.material.emissiveIntensity = 0.85;
      } else if (isHovered) {
        mesh.material.color.setHex(0x4d5b78);
        mesh.material.emissive.setHex(0xa3e635);
        mesh.material.emissiveIntensity = 0.28;
      } else {
        mesh.material.color.setHex(baseHex);
        mesh.material.emissive.setHex(0x000000);
        mesh.material.emissiveIntensity = 0;
      }
    }
  }

  _onResize() {
    if (!this.renderer || !this.camera) return;
    const width = this.container.clientWidth || 720;
    const height = this.container.clientHeight || 420;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  _animate() {
    this._raf = requestAnimationFrame(() => this._animate());

    if (this.leftStickPivot) {
      const targetRx = -(this.telemetry.ly || 0) * 0.34;
      const targetRz = -(this.telemetry.lx || 0) * 0.34;
      this.leftStickPivot.rotation.x += (targetRx - this.leftStickPivot.rotation.x) * 0.28;
      this.leftStickPivot.rotation.z += (targetRz - this.leftStickPivot.rotation.z) * 0.28;
    }

    if (this.rightStickPivot) {
      const targetRx = -(this.telemetry.ry || 0) * 0.34;
      const targetRz = -(this.telemetry.rx || 0) * 0.34;
      this.rightStickPivot.rotation.x += (targetRx - this.rightStickPivot.rotation.x) * 0.28;
      this.rightStickPivot.rotation.z += (targetRz - this.rightStickPivot.rotation.z) * 0.28;
    }

    // Subtle breathing float when idle and motion is allowed
    if (this.root && !this.reducedMotion) {
      const t = performance.now() * 0.0012;
      this.root.position.y = Math.sin(t) * 0.025;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
