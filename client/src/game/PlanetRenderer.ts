import * as THREE from 'three';
import type { PlanetTile, Unit } from '../net/api';

// ── Tile colour palette ────────────────────────────────────────
const TILE_COLORS: Record<string, number> = {
  plains:   0x4a7c3f,
  forest:   0x1e5229,
  mountain: 0x6b6b6b,
  desert:   0xc9a85c,
  snow:     0xdce8f0,
  lava:     0xc0391b,
  water:    0x1a6b9a,
  ocean:    0x0d3d6b,
};

const TILE_EMISSIVE: Record<string, number> = {
  lava:   0x7a1000,
  snow:   0x334455,
  ocean:  0x001133,
  water:  0x001a33,
};

// ── Unit icons (emoji as sprite texture) ──────────────────────
const UNIT_ICONS: Record<string, string> = {
  settler: '🏕️',
  warrior: '⚔️',
};

export interface TileClickEvent {
  tile: PlanetTile;
  mesh: THREE.Mesh;
}

export type TileClickHandler = (e: TileClickEvent) => void;

export class PlanetRenderer {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private planetGroup: THREE.Group;
  private tileMeshes: Map<string, THREE.Mesh> = new Map();
  private unitSprites: Map<number, THREE.Sprite> = new Map();
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2();
  private hoveredMesh: THREE.Mesh | null = null;
  private selectedMesh: THREE.Mesh | null = null;
  private onTileClick: TileClickHandler | null = null;

  // Orbit controls state
  private isDragging = false;
  private prevMouse = new THREE.Vector2();
  private spherical = new THREE.Spherical(5, Math.PI / 3, 0);
  private targetSpherical = new THREE.Spherical(5, Math.PI / 3, 0);

  // Fog of war
  private fogPlane: THREE.Mesh | null = null;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020408);

    // Stars
    this.addStarfield();

    // Camera
    this.camera = new THREE.PerspectiveCamera(60, container.clientWidth / container.clientHeight, 0.01, 100);
    this.updateCameraFromSpherical();

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    // Lights
    const ambient = new THREE.AmbientLight(0x334466, 0.8);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xfff0d0, 1.6);
    sun.position.set(6, 8, 4);
    sun.castShadow = true;
    this.scene.add(sun);

    // Planet group
    this.planetGroup = new THREE.Group();
    this.scene.add(this.planetGroup);

    // Atmosphere glow
    this.addAtmosphere();

    // Events
    this.setupEvents(container);

    // Render loop
    this.animate();
  }

  // ── Public API ────────────────────────────────────────────────

  loadTiles(tiles: PlanetTile[], subdivision: number) {
    // Clear existing
    while (this.planetGroup.children.length) {
      this.planetGroup.remove(this.planetGroup.children[0]);
    }
    this.tileMeshes.clear();

    const N = subdivision;
    const PLANET_RADIUS = 2.0;

    tiles.forEach(tile => {
      const pos = this.tileToSphere(tile.face, tile.u, tile.v, N, PLANET_RADIUS);
      const color = TILE_COLORS[tile.tile_type] ?? 0x444444;
      const emissive = TILE_EMISSIVE[tile.tile_type] ?? 0x000000;

      // Tile mesh — a flat box oriented outward
      const geo = new THREE.BoxGeometry(
        (1 / N) * Math.PI * 0.5 * 0.92,
        0.04,
        (1 / N) * Math.PI * 0.5 * 0.92
      );
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive,
        emissiveIntensity: tile.tile_type === 'lava' ? 0.4 : 0.05,
        roughness: tile.tile_type === 'water' || tile.tile_type === 'ocean' ? 0.2 : 0.85,
        metalness: tile.tile_type === 'mountain' ? 0.3 : 0.0,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.lookAt(new THREE.Vector3(0, 0, 0));
      mesh.rotateX(Math.PI / 2);

      // Fog of war: unexplored tiles are very dark
      if (!tile.explored) {
        (mesh.material as THREE.MeshStandardMaterial).color.set(0x080c12);
        (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
      }

      mesh.userData['tile'] = tile;
      mesh.receiveShadow = true;
      mesh.castShadow = false;

      this.tileMeshes.set(`${tile.face}_${tile.u}_${tile.v}`, mesh);
      this.planetGroup.add(mesh);

      // Rare deposit indicator
      if (tile.rare_deposit && tile.explored) {
        this.addDepositMarker(pos, tile.rare_deposit);
      }

      // Tile border lines (subtle)
      this.addTileOutline(mesh, pos, N, PLANET_RADIUS);
    });
  }

  placeUnits(units: Unit[], subdivision: number, planetId: number) {
    // Remove old sprites
    this.unitSprites.forEach(s => this.planetGroup.remove(s));
    this.unitSprites.clear();

    const PLANET_RADIUS = 2.0;

    units.forEach(unit => {
      if (
        unit.location_mode !== 'planet_surface' ||
        unit.planet_id !== planetId ||
        unit.planet_face == null
      ) return;

      const pos = this.tileToSphere(unit.planet_face, unit.planet_u!, unit.planet_v!, subdivision, PLANET_RADIUS + 0.06);
      const sprite = this.makeEmojiSprite(UNIT_ICONS[unit.unit_type] ?? '🔵');
      sprite.position.copy(pos);
      sprite.userData['unit'] = unit;
      this.planetGroup.add(sprite);
      this.unitSprites.set(unit.id, sprite);
    });
  }

  highlightTile(face: number, u: number, v: number, color: number) {
    const key = `${face}_${u}_${v}`;
    const mesh = this.tileMeshes.get(key);
    if (!mesh) return;
    (mesh.material as THREE.MeshStandardMaterial).emissive.set(color);
    (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.5;
  }

  clearHighlights() {
    this.tileMeshes.forEach((mesh, _key) => {
      const tile = mesh.userData['tile'] as PlanetTile;
      const emissive = TILE_EMISSIVE[tile.tile_type] ?? 0x000000;
      (mesh.material as THREE.MeshStandardMaterial).emissive.set(emissive);
      (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity =
        tile.tile_type === 'lava' ? 0.4 : 0.05;
    });
  }

  setTileClickHandler(fn: TileClickHandler) { this.onTileClick = fn; }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // Draw minimap onto a canvas
  drawMinimap(canvas: HTMLCanvasElement, tiles: PlanetTile[], subdivision: number) {
    const ctx = canvas.getContext('2d')!;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#020408';
    ctx.fillRect(0, 0, W, H);

    const N = subdivision;
    const cellW = W / N;
    const cellH = H / N;

    // Show only face 0 on minimap for now
    tiles.filter(t => t.face === 0).forEach(t => {
      const col = TILE_COLORS[t.tile_type] ?? 0x444444;
      const r = (col >> 16) & 0xff;
      const g = (col >> 8)  & 0xff;
      const b =  col        & 0xff;
      ctx.fillStyle = t.explored ? `rgb(${r},${g},${b})` : '#0a0f18';
      ctx.fillRect(t.u * cellW, t.v * cellH, cellW - 0.5, cellH - 0.5);
    });

    // Draw units
    ctx.fillStyle = '#00b4ff';
    tiles.filter(t => t.face === 0).forEach(t => {
      if (t.owner_player_id) {
        ctx.fillRect(t.u * cellW + 1, t.v * cellH + 1, cellW - 2, cellH - 2);
      }
    });
  }

  // ── Private helpers ────────────────────────────────────────────

  private tileToSphere(face: number, u: number, v: number, N: number, R: number): THREE.Vector3 {
    // Map (face, u, v) → cube face → sphere
    const fu = (u + 0.5) / N * 2 - 1; // [-1, 1]
    const fv = (v + 0.5) / N * 2 - 1;

    let x = 0, y = 0, z = 0;
    switch (face % 6) {
      case 0: x =  1; y = fv; z = fu; break; // +X
      case 1: x = -1; y = fv; z = -fu; break; // -X
      case 2: x = fu; y =  1; z = fv; break; // +Y (top)
      case 3: x = fu; y = -1; z = -fv; break; // -Y (bottom)
      case 4: x = fu; y = fv; z =  1; break; // +Z
      case 5: x = -fu; y = fv; z = -1; break; // -Z
    }
    // Normalise to sphere
    const len = Math.sqrt(x * x + y * y + z * z);
    return new THREE.Vector3((x / len) * R, (y / len) * R, (z / len) * R);
  }

  private addTileOutline(mesh: THREE.Mesh, pos: THREE.Vector3, N: number, R: number) {
    const size = (1 / N) * Math.PI * 0.5 * 0.92;
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size, 0.041, size));
    const mat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3 });
    const lines = new THREE.LineSegments(geo, mat);
    lines.position.copy(pos);
    lines.quaternion.copy(mesh.quaternion);
    this.planetGroup.add(lines);
  }

  private addDepositMarker(pos: THREE.Vector3, deposit: string) {
    const colors: Record<string, number> = {
      coal: 0x333333, iron: 0x8888aa, gold: 0xffd700,
      gems: 0x44ffcc, petrol: 0x224422, uranium: 0x88ff44,
      silicon: 0x8844ff, deuterium: 0x44aaff, dark_matter: 0xaa00ff,
    };
    const col = colors[deposit] ?? 0xffffff;
    const geo = new THREE.SphereGeometry(0.018, 6, 6);
    const mat = new THREE.MeshStandardMaterial({
      color: col, emissive: col, emissiveIntensity: 0.8, roughness: 0.2,
    });
    const sphere = new THREE.Mesh(geo, mat);
    // Float slightly above tile
    const dir = pos.clone().normalize();
    sphere.position.copy(pos.clone().add(dir.multiplyScalar(0.05)));
    this.planetGroup.add(sphere);
  }

  private addAtmosphere() {
    const geo = new THREE.SphereGeometry(2.18, 32, 32);
    const mat = new THREE.MeshPhongMaterial({
      color: 0x224466,
      transparent: true,
      opacity: 0.12,
      side: THREE.BackSide,
    });
    this.scene.add(new THREE.Mesh(geo, mat));
  }

  private addStarfield() {
    const count = 3000;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3]     = (Math.random() - 0.5) * 200;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 200;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 200;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.08, sizeAttenuation: true });
    this.scene.add(new THREE.Points(geo, mat));
  }

  private makeEmojiSprite(emoji: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.font = '44px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 32, 32);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.25, 0.25, 0.25);
    return sprite;
  }

  private setupEvents(container: HTMLElement) {
    // Mouse for orbit
    container.addEventListener('mousedown', e => {
      this.isDragging = true;
      this.prevMouse.set(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', () => { this.isDragging = false; });
    container.addEventListener('mousemove', e => {
      this.mouse.set(
        (e.clientX / container.clientWidth)  * 2 - 1,
        -(e.clientY / container.clientHeight) * 2 + 1
      );
      if (this.isDragging) {
        const dx = e.clientX - this.prevMouse.x;
        const dy = e.clientY - this.prevMouse.y;
        this.targetSpherical.theta -= dx * 0.008;
        this.targetSpherical.phi   += dy * 0.008;
        this.targetSpherical.phi    = Math.max(0.2, Math.min(Math.PI - 0.2, this.targetSpherical.phi));
        this.prevMouse.set(e.clientX, e.clientY);
      }
    });

    // Scroll to zoom
    container.addEventListener('wheel', e => {
      this.targetSpherical.radius += e.deltaY * 0.005;
      this.targetSpherical.radius  = Math.max(2.8, Math.min(9, this.targetSpherical.radius));
    }, { passive: true });

    // Click for tile selection
    container.addEventListener('click', e => {
      if (this.isDragging) return;
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const meshes = Array.from(this.tileMeshes.values());
      const hits = this.raycaster.intersectObjects(meshes);
      if (hits.length) {
        const mesh = hits[0].object as THREE.Mesh;
        const tile = mesh.userData['tile'] as PlanetTile;
        if (tile.explored && this.onTileClick) {
          this.clearHighlights();
          this.highlightTile(tile.face, tile.u, tile.v, 0x00b4ff);
          this.onTileClick({ tile, mesh });
        }
      }
    });

    // Touch support (basic)
    let lastTouch: Touch | null = null;
    container.addEventListener('touchstart', e => {
      lastTouch = e.touches[0];
    });
    container.addEventListener('touchmove', e => {
      if (!lastTouch) return;
      const t = e.touches[0];
      const dx = t.clientX - lastTouch.clientX;
      const dy = t.clientY - lastTouch.clientY;
      this.targetSpherical.theta -= dx * 0.012;
      this.targetSpherical.phi   += dy * 0.012;
      this.targetSpherical.phi    = Math.max(0.2, Math.min(Math.PI - 0.2, this.targetSpherical.phi));
      lastTouch = t;
    });

    // Resize
    window.addEventListener('resize', () => {
      this.resize(container.clientWidth, container.clientHeight);
    });
  }

  private updateCameraFromSpherical() {
    this.camera.position.setFromSpherical(this.spherical);
    this.camera.lookAt(0, 0, 0);
  }

  private animate = () => {
    requestAnimationFrame(this.animate);

    // Smooth camera
    this.spherical.theta += (this.targetSpherical.theta - this.spherical.theta) * 0.1;
    this.spherical.phi   += (this.targetSpherical.phi   - this.spherical.phi)   * 0.1;
    this.spherical.radius += (this.targetSpherical.radius - this.spherical.radius) * 0.1;
    this.updateCameraFromSpherical();

    // Slow planet auto-rotation when not dragging
    if (!this.isDragging) {
      this.planetGroup.rotation.y += 0.0005;
    }

    // Hover highlight
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const meshes = Array.from(this.tileMeshes.values());
    const hits = this.raycaster.intersectObjects(meshes);
    if (this.hoveredMesh && this.hoveredMesh !== this.selectedMesh) {
      const t = this.hoveredMesh.userData['tile'] as PlanetTile;
      const emissive = TILE_EMISSIVE[t.tile_type] ?? 0x000000;
      (this.hoveredMesh.material as THREE.MeshStandardMaterial).emissive.set(emissive);
      (this.hoveredMesh.material as THREE.MeshStandardMaterial).emissiveIntensity = t.tile_type === 'lava' ? 0.4 : 0.05;
    }
    if (hits.length) {
      const m = hits[0].object as THREE.Mesh;
      if (m !== this.selectedMesh && (m.userData['tile'] as PlanetTile)?.explored) {
        (m.material as THREE.MeshStandardMaterial).emissive.set(0x336688);
        (m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.35;
        this.hoveredMesh = m;
      }
    } else {
      this.hoveredMesh = null;
    }

    this.renderer.render(this.scene, this.camera);
  };
}
