import * as THREE from 'three';
import type { RackSounds } from './rack-sounds';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * The 3D rack: shelves of pouches plus a basket. Plain three.js, no React.
 * The cart is the source of truth: picking a pouch calls `onPick`, and the
 * basket contents are then reconciled from whatever `setCart` receives.
 */

export interface RackItem {
  id: string;
  name: string;
  priceLabel: string;
  stock: number;
  /** Straightened front-of-pack artwork, if we have it. */
  packTexture?: string;
  /** Product photo, used on a generic pouch when there is no packTexture. */
  photo?: string;
}

export interface RackRow {
  label: string;
  items: RackItem[];
}

export interface RackCallbacks {
  /** Add one to the cart. Return false if it could not be added. */
  onPick: (id: string) => boolean;
  /**
   * The pack being looked at, or null when the pointer moves off. `chosen` is
   * true for a press, false for a hover that may only be passing over.
   */
  onActive: (id: string | null, chosen: boolean) => void;
  onBasket: () => void;
}

const PACK_W = 1;
const PACK_H = 1.45;
const PACK_D = 0.4;
const SLOT_W = 1.17;
const SHELF_H = 2;
const SHELF_T = 0.1;
const SHELF_DEPTH = 1.5;
const FRONT_Z = 0.42;
const COPY_GAP = 0.42;
const MAX_COPIES = 3;
const MAX_IN_BASKET = 9;
const BASKET_PACK_SCALE = 0.62;
const DRAG_THRESHOLD = 6;
const LAMP = 1.5;
const ZOOM = 1.9; // on-screen size of the focused pack
const ZOOM_Z = 1.5; // how far it comes off the shelf
const FASCIA_H = 0.31; // front lip of each shelf, carries the price cards
const WALL_COLOR = '#4a4f3f';

interface Slot {
  item: RackItem;
  group: THREE.Group;
  copies: THREE.Mesh[];
  hit: THREE.Mesh;
  materials: THREE.MeshStandardMaterial[];
  card: THREE.MeshBasicMaterial;
  /** Slides the queue forward after a pick; eases back to 0. */
  shift: number;
  lift: number;
  /** Seconds before the next pack may zoom, so a picked one can be seen leaving. */
  hold: number;
  /** 1 = fully lit, lower while another product has the focus. */
  light: number;
  remaining: number;
}

interface BasketPack {
  id: string;
  mesh: THREE.Mesh;
  place: number; // index in the basket, or -1 when it sinks out of sight
  t: number; // flight progress, 1 = landed
  from: THREE.Vector3;
  fromRot: THREE.Euler;
  fromScale: number;
  leaving: boolean;
}

interface Drag {
  slot: Slot | null;
  pointerId: number;
  startX: number;
  startY: number;
  startYaw: number;
  moved: boolean;
  ghost: THREE.Mesh | null;
}

function pouchGeometry() {
  const cols = 18;
  const rows = 22;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];

  for (const side of [1, -1]) {
    const base = position.length / 3;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const taper = 0.9 + 0.1 * v; // narrower at the foot, like the real pack
      const fullness = Math.cos((Math.PI / 2) * Math.pow(v, 1.5));
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const edge = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(2 * u - 1), 2.6)));
        position.push(
          (u - 0.5) * PACK_W * taper,
          v * PACK_H,
          side * (0.012 + (PACK_D / 2) * edge * fullness)
        );
        uv.push(u, v);
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = base + r * (cols + 1) + c;
        const b = a + 1;
        const d = a + cols + 1;
        const e = d + 1;
        if (side === 1) index.push(a, b, d, b, e, d);
        else index.push(a, d, b, b, d, e);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.addGroup(0, index.length / 2, 0);
  g.addGroup(index.length / 2, index.length / 2, 1);
  g.computeVertexNormals();
  return g;
}

function makeCanvas(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d')! };
}

function canvasTexture(canvas: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Planks: maps the grain along the longest side of every face, at real scale. */
function plankGeometry(w: number, h: number, d: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  // Shift each plank to a different part of the texture so none look cloned
  const shift = (w * 7.13 + h * 3.71 + d * 1.37) % 1;
  faces.forEach(([fu, fv], f) => {
    for (let i = f * 4; i < f * 4 + 4; i++) {
      const a = uv.getX(i) * fu;
      const b = uv.getY(i) * fv;
      const [along, across] = fu >= fv ? [a, b] : [b, a];
      uv.setXY(i, along / 4 + shift, across / 2 + shift * 1.7);
    }
  });
  return g;
}

/** Closed tube through a function of angle; used for all the basket canes. */
function loopTube(at: (a: number) => [number, number, number], radius: number, segments: number, closed = true) {
  const points = Array.from({ length: segments }, (_, i) => {
    const t = closed ? i / segments : i / (segments - 1);
    return new THREE.Vector3(...at(t * Math.PI * 2));
  });
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed), segments, radius, 6, closed);
}

/** Soft dark smudge that grounds an object where the shadow map is too crisp. */
function contactTexture() {
  const { canvas, ctx } = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
  g.addColorStop(0, 'rgba(18,10,4,0.75)');
  g.addColorStop(0.55, 'rgba(18,10,4,0.32)');
  g.addColorStop(1, 'rgba(18,10,4,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return canvasTexture(canvas);
}

/** Warm wash from the light strip, brightest under the shelf above. */
function glowTexture() {
  const { canvas, ctx } = makeCanvas(16, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(255,206,138,0.75)');
  g.addColorStop(0.3, 'rgba(255,190,116,0.32)');
  g.addColorStop(1, 'rgba(255,180,100,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  return canvasTexture(canvas);
}

/** Shrinks text until it fits, then draws it centred. */
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  size: number,
  font: (px: number) => string
) {
  let px = size;
  ctx.font = font(px);
  while (px > 14 && ctx.measureText(text).width > maxWidth) {
    px -= 2;
    ctx.font = font(px);
  }
  ctx.fillText(text, x, y, maxWidth);
}

function cssFont(variable: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return v || fallback;
}

function tagTexture(item: RackItem, soldOut: boolean) {
  const sans = cssFont('--font-sans', 'sans-serif');
  const serif = cssFont('--font-serif', 'serif');
  const { canvas, ctx } = makeCanvas(512, 154);
  ctx.fillStyle = '#f8f3e8';
  ctx.fillRect(0, 0, 512, 154);
  ctx.textAlign = 'center';
  ctx.fillStyle = soldOut ? '#8d867b' : '#2a2118';
  fitText(ctx, soldOut ? 'Sold out' : item.priceLabel, 256, 76, 440, 66, (p) => `600 ${p}px ${serif}`);
  ctx.fillStyle = '#6b6050';
  fitText(ctx, item.name, 256, 126, 470, 36, (p) => `500 ${p}px ${sans}`);
  return canvasTexture(canvas);
}

/** Gilt lettering on a transparent ground. */
function letteringTexture(text: string, w: number, h: number, size: number, spacing = 0) {
  const serif = cssFont('--font-serif', 'serif');
  const { canvas, ctx } = makeCanvas(w, h);
  const g = ctx.createLinearGradient(0, h * 0.2, 0, h * 0.8);
  g.addColorStop(0, '#f3dca6');
  g.addColorStop(0.5, '#d3aa62');
  g.addColorStop(1, '#ecd096');
  ctx.fillStyle = g;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = `${spacing}px`;
  fitText(ctx, text, w / 2, h / 2, w * 0.95, size, (p) => `500 ${p}px ${serif}`);
  return canvasTexture(canvas);
}

/** Generic white pouch carrying the product photo, for products without artwork. */
function genericPackTexture(item: RackItem, onReady: () => void) {
  const serif = cssFont('--font-serif', 'serif');
  const { canvas, ctx } = makeCanvas(512, 768);
  ctx.fillStyle = '#f3f1ed';
  ctx.fillRect(0, 0, 512, 768);
  ctx.fillStyle = '#e2dfd8';
  ctx.fillRect(24, 66, 464, 4);
  ctx.fillRect(24, 80, 464, 3);
  ctx.fillStyle = '#2a3a1c';
  ctx.textAlign = 'center';

  const lines: string[] = [];
  ctx.font = `600 44px ${serif}`;
  for (const word of item.name.split(/\s+/)) {
    const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && ctx.measureText(joined).width <= 400) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  lines.slice(0, 3).forEach((l, i) =>
    fitText(ctx, l, 256, 580 + i * 50, 410, 44, (p) => `600 ${p}px ${serif}`)
  );

  const texture = canvasTexture(canvas);
  if (item.photo) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 66, 130, 380, 380);
      texture.needsUpdate = true;
      onReady();
    };
    img.src = item.photo.replace('/image/upload/', '/image/upload/w_400,h_400,c_fill/');
  }
  return texture;
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export class RackEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 0.1, 100);
  private raycaster = new THREE.Raycaster();
  private packGeometry = pouchGeometry();
  private backMaterial = new THREE.MeshStandardMaterial({ color: '#efece6', roughness: 0.55 });
  private brass = new THREE.MeshStandardMaterial({ color: '#c39a55', metalness: 1, roughness: 0.3 });
  private contact = new THREE.MeshBasicMaterial({
    map: contactTexture(),
    transparent: true,
    depthWrite: false,
  });
  private parallax = 0;
  private lamps: THREE.PointLight[] = [];
  private roomLight = 1;
  private cameraDistance = 12;
  private slots: Slot[] = [];
  private basket = new THREE.Group();
  private basketHit!: THREE.Mesh;
  private basketBump = 0;
  private packs: BasketPack[] = [];
  private pickedFrom = new Map<string, { pos: THREE.Vector3; rot: THREE.Euler; scale: number }>();
  private cart = new Map<string, number>();
  private cartReady = false;
  private highlighted: string | null = null;
  private drag: Drag | null = null;
  private yaw = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 0.3;
  private yawTarget = 0;
  private bounds = { x0: 0, x1: 0, y0: 0, y1: 0 };
  private frame = 0;
  private last = 0;
  private resizeObserver: ResizeObserver;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private disposed = false;
  private screen: HTMLElement | null = null;
  private screenBox = { x: 0, y0: 0, y1: 0, w: 0, z: 0 };

  constructor(
    private host: HTMLElement,
    rows: RackRow[],
    private capacity: number,
    private stacked: boolean,
    private cb: RackCallbacks,
    private sounds: RackSounds
  ) {
    // Throws when WebGL is unavailable; the caller falls back to the grid.
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping; // keeps label colours true
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const el = this.renderer.domElement;
    el.style.display = 'block';
    el.style.touchAction = 'pan-y';
    el.setAttribute('aria-hidden', 'true');
    host.appendChild(el);

    // Soft studio reflections, mostly for the brass
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.26;
    this.scene.background = new THREE.Color(WALL_COLOR);
    pmrem.dispose();

    this.buildRack(rows);
    this.buildLights();

    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('touchstart', this.onTouchStart, { passive: false });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  // ---------------------------------------------------------------- building

  private tiled(url: string, x = 1, y = 1) {
    const t = new THREE.TextureLoader().load(url, () => this.wake());
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(x, y);
    t.anisotropy = 8;
    return t;
  }

  private add(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, shadows = true) {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = shadows;
    this.scene.add(mesh);
    return mesh;
  }

  private addContact(w: number, d: number, x: number, y: number, z: number) {
    const mesh = this.add(new THREE.PlaneGeometry(w, d), this.contact, x, y + 0.004, z, false);
    mesh.rotation.x = -Math.PI / 2;
  }

  private buildRack(rows: RackRow[]) {
    const width = this.capacity * SLOT_W + 0.16;
    const top = rows.length * SHELF_H;
    const floor = this.stacked ? -1.9 : -0.6;
    const midZ = FRONT_Z + 0.3 - SHELF_DEPTH / 2;
    const frontEdge = midZ + SHELF_DEPTH / 2;
    const rear = midZ - SHELF_DEPTH / 2;
    const headH = 0.4;
    const frameTop = top + headH;
    const side = 0.12;

    const walnut = this.tiled('/rack/walnut.webp');
    const wood = new THREE.MeshStandardMaterial({ map: walnut, roughness: 0.48 });
    const backWood = new THREE.MeshStandardMaterial({ map: walnut, color: '#b5a596', roughness: 0.7 });
    const plank = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material = wood) =>
      this.add(plankGeometry(w, h, d), m, x, y, z);

    // Carcass
    for (const s of [-1, 1]) {
      plank(side, frameTop - floor, SHELF_DEPTH, s * (width / 2 + side / 2), (frameTop + floor) / 2, midZ);
      // Slim brass inlay down each upright
      this.add(
        new THREE.BoxGeometry(0.022, frameTop - floor - 0.2, 0.012),
        this.brass, s * (width / 2 + side / 2), (frameTop + floor) / 2, frontEdge + 0.004, false
      );
    }
    plank(width, frameTop - floor, 0.05, 0, (frameTop + floor) / 2, rear + 0.025, backWood);
    plank(width + side * 2 + 0.16, 0.09, SHELF_DEPTH + 0.12, 0, frameTop + 0.045, midZ + 0.02);
    this.add(new THREE.BoxGeometry(width + side * 2 + 0.1, 0.022, SHELF_DEPTH + 0.06), this.brass, 0, frameTop - 0.011, midZ + 0.02);
    plank(width, headH - 0.02, 0.06, 0, top + headH / 2, frontEdge - 0.05);

    const brand = process.env.NEXT_PUBLIC_APP_NAME || 'Nepal Shop';
    this.add(
      new THREE.PlaneGeometry(2.7, 0.3375),
      new THREE.MeshBasicMaterial({ map: letteringTexture(brand, 1280, 160, 92, 5), transparent: true, toneMapped: false }),
      0, top + headH / 2 + 0.02, frontEdge - 0.015, false
    );

    // Fluted base cabinet
    const baseTop = -SHELF_T - 0.02;
    const baseH = baseTop - floor;
    plank(width, baseH, 0.05, 0, floor + baseH / 2, frontEdge - 0.1);
    const pitch = 0.11;
    const count = Math.floor(width / pitch);
    const flutes = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(pitch * 0.46, pitch * 0.46, baseH - 0.14, 10),
      new THREE.MeshStandardMaterial({ map: walnut, color: '#cbb9a8', roughness: 0.5 }),
      count
    );
    const m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      m.setPosition((i - (count - 1) / 2) * pitch, floor + baseH / 2 + 0.07, frontEdge - 0.075);
      flutes.setMatrixAt(i, m);
    }
    flutes.castShadow = flutes.receiveShadow = true;
    this.scene.add(flutes);
    this.add(new THREE.BoxGeometry(width, 0.1, 0.03), this.brass, 0, floor + 0.05, frontEdge - 0.03);

    const glow = new THREE.MeshBasicMaterial({
      map: glowTexture(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      opacity: 0.55,
    });
    const strip = new THREE.MeshBasicMaterial({ color: '#ffe3b3', toneMapped: false });

    rows.forEach((row, r) => {
      const y = top - (r + 1) * SHELF_H;
      const ceiling = y + SHELF_H - (r === 0 ? 0 : SHELF_T);
      plank(width, SHELF_T, SHELF_DEPTH - 0.06, 0, y - SHELF_T / 2, midZ - 0.03);
      plank(width, FASCIA_H, 0.06, 0, y - FASCIA_H / 2, frontEdge - 0.03);
      this.add(new THREE.BoxGeometry(width, 0.022, 0.07), this.brass, 0, y - 0.004, frontEdge - 0.028, false);

      // Light strip tucked behind the lip above, and its wash on the back panel
      this.add(new THREE.BoxGeometry(width - 0.2, 0.025, 0.05), strip, 0, ceiling - 0.02, rear + 0.16, false);
      this.add(new THREE.PlaneGeometry(width, SHELF_H - SHELF_T), glow, 0, (y + ceiling) / 2, rear + 0.056, false);
      for (const s of [-1, 1]) {
        const lamp = new THREE.PointLight('#ffcf90', LAMP, 3.2, 1.5);
        lamp.position.set((s * width) / 4, ceiling - 0.2, frontEdge - 0.55);
        this.scene.add(lamp);
        this.lamps.push(lamp);
      }

      // Category plaque under the lip above; skipped when a category continues
      if (row.label !== rows[r - 1]?.label) {
        const py = y + SHELF_H - (r === 0 ? 0 : FASCIA_H) - 0.115;
        const k = this.stacked ? 1.05 : 0.9;
        this.add(new THREE.BoxGeometry(1.5 * k, 0.22 * k, 0.02), this.brass, 0, py, frontEdge - 0.05);
        this.add(plankGeometry(1.5 * k - 0.035, 0.22 * k - 0.035, 0.02), wood, 0, py, frontEdge - 0.045, false);
        this.add(
          new THREE.PlaneGeometry(1.42 * k, 0.1775 * k),
          new THREE.MeshBasicMaterial({ map: letteringTexture(row.label, 1024, 128, 96, 2), transparent: true, toneMapped: false }),
          0, py, frontEdge - 0.03, false
        );
      }

      const start = (-(row.items.length - 1) * SLOT_W) / 2;
      row.items.forEach((item, i) => this.buildSlot(item, start + i * SLOT_W, y, frontEdge));
    });

    // Room
    this.add(
      new THREE.PlaneGeometry(60, 30),
      new THREE.MeshStandardMaterial({ map: this.tiled('/rack/plaster.webp', 9, 4.5), color: WALL_COLOR, roughness: 0.95 }),
      0, floor + 15, rear - 0.02
    ).castShadow = false;
    const stone = this.tiled('/rack/stone.webp', 12, 4);
    const ground = this.add(
      new THREE.PlaneGeometry(60, 20),
      new THREE.MeshStandardMaterial({ map: stone, color: '#a89a80', roughness: 0.7 }),
      0, floor, rear + 10
    );
    ground.castShadow = false;
    ground.rotation.x = -Math.PI / 2;
    this.addContact(width * 1.25, 1.6, 0, floor, frontEdge);

    this.buildBasket();
    const plinthH = this.stacked ? 0.12 : 0.8;
    const plinthR = this.stacked ? 1.12 : 1.02;
    const px = this.stacked ? 0 : width / 2 + 1.5;
    const pz = this.stacked ? 2.05 : 0.5;
    const plinth = new THREE.MeshStandardMaterial({ map: this.tiled('/rack/stone.webp', 3, 1), color: '#d6cab5', roughness: 0.6 });
    this.add(new THREE.CylinderGeometry(plinthR, plinthR, plinthH, 72), plinth, px, floor + plinthH / 2, pz);
    this.addContact(plinthR * 3, plinthR * 2.8, px, floor, pz);
    this.addContact(2, 1.9, px, floor + plinthH, pz);
    this.basket.position.set(px, floor + plinthH, pz);

    // The patch of wall above the basket, where the product screen hangs
    this.screenBox = { x: width / 2 + 0.42, y0: 1.72, y1: frameTop - 0.32, w: 2.6, z: rear + 0.1 };

    this.bounds = {
      x0: -width / 2 - (this.stacked ? 0.15 : 0.35),
      x1: this.stacked ? width / 2 + 0.15 : width / 2 + 2.65,
      y0: floor - (this.stacked ? 0.5 : 0.2),
      y1: frameTop + (this.stacked ? 0.55 : 0.2),
    };
  }

  private buildSlot(item: RackItem, x: number, y: number, frontEdge: number) {
    let map: THREE.Texture;
    if (item.packTexture) {
      map = new THREE.TextureLoader().load(item.packTexture, () => this.wake());
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
    } else {
      map = genericPackTexture(item, () => this.wake());
    }
    const materials = [new THREE.MeshStandardMaterial({ map, roughness: 0.5 }), this.backMaterial];

    const group = new THREE.Group();
    group.position.set(x, y, 0);
    const copies = Array.from({ length: MAX_COPIES }, () => {
      const mesh = this.packMesh(materials);
      group.add(mesh);
      return mesh;
    });

    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(SLOT_W * 0.92, PACK_H + 0.35, 0.6),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(0, PACK_H / 2 - 0.1, FRONT_Z);
    group.add(hit);

    const holder = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.29, 0.02), this.brass);
    holder.position.set(0, -FASCIA_H / 2 - 0.012, frontEdge + 0.012);
    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.265),
      new THREE.MeshBasicMaterial({ map: tagTexture(item, item.stock <= 0), toneMapped: false })
    );
    card.position.set(0, -FASCIA_H / 2 - 0.012, frontEdge + 0.024);
    holder.castShadow = true;
    if (this.stacked) {
      holder.scale.set(1.12, 1.05, 1); // a little more legible on phones
      card.scale.set(1.12, 1.05, 1);
    }
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.5), this.contact);
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0, 0.004, FRONT_Z - 0.3);
    group.add(holder, card, contact);

    this.scene.add(group);
    this.slots.push({ item, group, copies, hit, materials, card: card.material, shift: 0, lift: 0, hold: 0, light: 1, remaining: item.stock });
  }

  private packMesh(materials: THREE.Material[]) {
    const mesh = new THREE.Mesh(this.packGeometry, materials);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }

  private buildBasket() {
    const cane = new THREE.MeshStandardMaterial({ color: '#c39a66', roughness: 0.7 });
    const caneDark = new THREE.MeshStandardMaterial({ color: '#a77d4b', roughness: 0.75 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, y = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.y = y;
      mesh.castShadow = mesh.receiveShadow = true;
      this.basket.add(mesh);
      return mesh;
    };
    const H = 0.86;
    const radius = (y: number) => 0.72 + 0.23 * Math.sin((y / H) * (Math.PI / 2));

    // Real over-under weave: each course passes in front of every other stake
    const stakes = 44;
    const courses = 14;
    for (let c = 0; c < courses; c++) {
      const y = 0.03 + (c / (courses - 1)) * (H - 0.07);
      const phase = c % 2 ? Math.PI : 0;
      add(
        loopTube(
          (a) => {
            const rr = radius(y) + 0.02 * Math.sin((a * stakes) / 2 + phase);
            return [Math.cos(a) * rr, y, Math.sin(a) * rr];
          },
          0.031,
          stakes * 5
        ),
        c % 5 === 4 ? caneDark : cane
      );
    }
    const stakeCurve = new THREE.CatmullRomCurve3(
      [0, 0.25, 0.5, 0.75, 1].map((t) => new THREE.Vector3(radius(t * H), t * H, 0))
    );
    const stakeMesh = new THREE.InstancedMesh(new THREE.TubeGeometry(stakeCurve, 10, 0.02, 5), caneDark, stakes);
    const m = new THREE.Matrix4();
    for (let i = 0; i < stakes; i++) stakeMesh.setMatrixAt(i, m.makeRotationY((i / stakes) * Math.PI * 2));
    stakeMesh.castShadow = true;
    this.basket.add(stakeMesh);

    // Two-strand twisted rim and handle
    const twist = (
      base: (a: number) => [number, number, number],
      turns: number,
      r: number,
      segments: number,
      closed: boolean
    ) => {
      for (const p of [0, Math.PI]) {
        add(
          loopTube(
            (a) => {
              const [x, y, z] = base(a);
              const t = a * turns + p;
              const out = 1 + (Math.cos(t) * r) / Math.max(0.3, Math.hypot(x, closed ? z : y - H));
              return closed
                ? [x * out, y + Math.sin(t) * r, z * out]
                : [x * out, H + (y - H) * out, z + Math.sin(t) * r];
            },
            r * 1.05,
            segments,
            closed
          ),
          p ? caneDark : cane
        );
      }
    };
    twist((a) => [Math.cos(a) * 0.96, H, Math.sin(a) * 0.96], 22, 0.034, 260, true);
    // Leaning back so it never hides a label
    const lean = 0.95;
    twist(
      (a) => {
        const t = a / 2;
        const up = Math.sin(t) * 0.92;
        return [Math.cos(t) * 0.94, H + up * Math.cos(lean), -up * Math.sin(lean)];
      },
      11, 0.032, 160, false
    );

    // Linen liner, folded over the rim with a loose hem
    const linen = new THREE.MeshStandardMaterial({
      map: this.tiled('/rack/linen.webp', 8, 1),
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    const profile: [number, number][] = [
      [0.02, 0.1], [0.66, 0.1], [0.78, 0.45], [0.88, 0.84], [0.93, 0.95], [1.0, 0.965], [1.06, 0.92], [1.055, 0.72],
    ];
    const cloth = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 120);
    const pos = cloth.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const ring = i % profile.length;
      if (ring < 5) continue;
      const a = Math.atan2(pos.getZ(i), pos.getX(i));
      const k = (ring - 4) / 3;
      const ripple = 1 + k * (0.014 * Math.sin(a * 17) + 0.01 * Math.sin(a * 9 + 1));
      pos.setXYZ(i, pos.getX(i) * ripple, pos.getY(i) + k * 0.022 * Math.sin(a * 6 + 2), pos.getZ(i) * ripple);
    }
    cloth.computeVertexNormals();
    add(cloth, linen);

    this.basketHit = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 1.9, 1.9),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.basketHit.position.y = 0.8;
    this.basket.add(this.basketHit);
    this.scene.add(this.basket);
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight('#fff6e8', '#5a4a36', 0.7));
    const sun = new THREE.DirectionalLight('#fff4e4', 1.75);
    const { x0, x1, y0, y1 } = this.bounds;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    sun.position.set(cx - 4.5, cy + 7, 10);
    sun.target.position.set(cx, cy, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const r = Math.max(x1 - x0, y1 - y0) / 2 + 1.5;
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 30 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 7;
    this.scene.add(sun, sun.target);
  }

  // ------------------------------------------------------------- public API

  setCart(cart: Map<string, number>) {
    const animate = this.cartReady && !this.reducedMotion;
    this.cartReady = true;
    this.cart = cart;

    for (const slot of this.slots) {
      slot.remaining = Math.max(0, slot.item.stock - (cart.get(slot.item.id) ?? 0));
      const want = cart.get(slot.item.id) ?? 0;
      const mine = this.packs.filter((p) => p.id === slot.item.id && !p.leaving && p.place >= 0);

      for (const extra of mine.slice(Math.min(want, mine.length))) {
        extra.leaving = true;
        if (this.reducedMotion) extra.mesh.scale.setScalar(0);
      }

      const origin = this.pickedFrom.get(slot.item.id);
      this.pickedFrom.delete(slot.item.id);
      for (let n = mine.length; n < want; n++) {
        const place = this.freePlace();
        // Basket looks full: still show the flight, then let it sink in
        if (place < 0 && !origin) break;
        this.addToBasket(slot, place, animate, origin);
        if (place < 0) break;
      }
    }
    this.wake();
  }

  /** Hangs an HTML element on the wall above the basket and keeps it there. */
  mountScreen(el: HTMLElement | null) {
    this.screen = el;
    this.wake();
  }

  highlight(id: string | null) {
    if (id && id !== this.highlighted) this.sounds.hover();
    this.highlighted = id;
    this.wake();
  }

  /** Used by the keyboard list; pointer picks go through the same path. */
  pick(id: string) {
    const slot = this.slots.find((s) => s.item.id === id);
    if (!slot) return;
    this.sounds.unlock();
    if (slot.remaining > 0) this.sounds.pull();
    const front = slot.copies[0];
    this.commit(slot, front.position.clone().add(slot.group.position), front.rotation.clone(), front.scale.x);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // ----------------------------------------------------------------- basket

  private freePlace() {
    const used = new Set(this.packs.filter((p) => !p.leaving).map((p) => p.place));
    for (let i = 0; i < MAX_IN_BASKET; i++) if (!used.has(i)) return i;
    return -1;
  }

  /** Resting pose in world space. Fills the back row first, then forwards. */
  private restPose(place: number) {
    const i = Math.max(place, 0);
    const row = Math.floor(i / 3);
    const col = [0, -1, 1][i % 3];
    const pos = new THREE.Vector3(
      col * (0.46 - row * 0.02),
      place < 0 ? -0.1 : 0.52 - row * 0.13,
      -0.36 + row * 0.34
    ).add(this.basket.position);
    const rot = new THREE.Euler(-0.12, col * -0.12, col * -0.13 + (row - 1) * 0.04);
    return { pos, rot };
  }

  private addToBasket(
    slot: Slot,
    place: number,
    animate: boolean,
    origin?: { pos: THREE.Vector3; rot: THREE.Euler; scale: number }
  ) {
    const mesh = this.packMesh(slot.materials);
    const rest = this.restPose(place);
    const from = origin?.pos ?? rest.pos.clone().add(new THREE.Vector3(0, 1.4, 0));
    this.scene.add(mesh);
    this.packs.push({
      id: slot.item.id,
      mesh,
      place,
      t: animate ? 0 : 1,
      from,
      fromRot: origin?.rot ?? rest.rot,
      fromScale: origin?.scale ?? BASKET_PACK_SCALE,
      leaving: false,
    });
  }

  private commit(slot: Slot, pos: THREE.Vector3, rot: THREE.Euler, scale: number) {
    if (slot.remaining <= 0) {
      this.cb.onPick(slot.item.id); // lets the UI explain why
      return;
    }
    this.pickedFrom.set(slot.item.id, { pos, rot, scale });
    if (this.cb.onPick(slot.item.id)) {
      slot.lift = 0;
      if (!this.reducedMotion) {
        slot.shift = COPY_GAP;
        slot.hold = 0.8;
      }
    } else {
      this.pickedFrom.delete(slot.item.id);
    }
    this.wake();
  }

  // ---------------------------------------------------------------- pointer

  private ndc(e: { clientX: number; clientY: number }) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1
    );
  }

  private hitTest(e: { clientX: number; clientY: number }): Slot | 'basket' | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hits = this.raycaster.intersectObjects([...this.slots.map((s) => s.hit), this.basketHit]);
    if (!hits.length) return null;
    if (hits[0].object === this.basketHit) return 'basket';
    return this.slots.find((s) => s.hit === hits[0].object) ?? null;
  }

  private overBasket(e: { clientX: number; clientY: number }) {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    return this.raycaster.intersectObject(this.basketHit).length > 0;
  }

  /** Touching a pack grabs it; touching anywhere else still scrolls the page. */
  private onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    const hit = this.hitTest(e.touches[0]);
    if (hit && hit !== 'basket' && e.cancelable) e.preventDefault();
  };

  private onDown = (e: PointerEvent) => {
    if (this.drag || e.button !== 0) return;
    this.sounds.unlock();
    const hit = this.hitTest(e);
    const slot = hit && hit !== 'basket' ? hit : null;
    this.drag = {
      slot,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startYaw: this.yawTarget,
      moved: false,
      ghost: null,
    };
    this.renderer.domElement.setPointerCapture(e.pointerId);
    if (slot) {
      this.highlighted = slot.item.id;
      this.cb.onActive(slot.item.id, true);
    }
    this.wake();
  };

  private onMove = (e: PointerEvent) => {
    const el = this.renderer.domElement;
    const d = this.drag;
    if (!d) {
      if (e.pointerType !== 'mouse') return;
      if (!this.reducedMotion) {
        this.parallax = this.ndc(e).x * 0.07;
        this.wake();
      }
      const hit = this.hitTest(e);
      const slot = hit && hit !== 'basket' ? hit : null;
      el.style.cursor = slot ? 'grab' : hit ? 'pointer' : 'default';
      const id = slot?.item.id ?? null;
      // Reported on every real movement, so the UI can wait for the mouse to settle
      if (id !== this.highlighted || Math.hypot(e.movementX, e.movementY) > 2) this.cb.onActive(id, false);
      if (id !== this.highlighted) {
        this.highlighted = id;
        if (id) this.sounds.hover();
        this.wake();
      }
      return;
    }
    if (e.pointerId !== d.pointerId) return;

    const dx = e.clientX - d.startX;
    if (!d.moved && Math.hypot(dx, e.clientY - d.startY) < DRAG_THRESHOLD) return;
    d.moved = true;
    el.style.cursor = 'grabbing';

    if (!d.slot) {
      this.yawTarget = THREE.MathUtils.clamp(d.startYaw - dx * 0.0025, -0.45, 0.45);
    } else if (d.slot.remaining > 0) {
      if (!d.ghost) {
        d.ghost = this.packMesh(d.slot.materials);
        d.ghost.scale.setScalar(d.slot.copies[0].scale.x);
        d.slot.lift = 0;
        this.scene.add(d.ghost);
        this.sounds.pull();
      }
      // Carry the pack on a plane in front of the shelves, held by its middle
      this.raycaster.setFromCamera(this.ndc(e), this.camera);
      const z = Math.max(FRONT_Z + 0.9, this.basket.position.z);
      const at = this.raycaster.ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(0, 0, 1), -z),
        new THREE.Vector3()
      );
      if (at) {
        const over = this.overBasket(e);
        // Shrinks smoothly from its zoomed size while being carried
        const s = THREE.MathUtils.lerp(d.ghost.scale.x, over ? 0.78 : 0.95, 0.3);
        d.ghost.scale.setScalar(s);
        d.ghost.position.set(at.x, at.y - (PACK_H * s) / 2, at.z);
        d.ghost.rotation.set(0.08, 0, THREE.MathUtils.clamp(-e.movementX * 0.015, -0.25, 0.25));
        this.basketBump = over ? 0.6 : this.basketBump;
      }
    }
    this.wake();
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.sounds.unlock(); // touch only counts as a gesture on release
    this.drag = null;
    this.renderer.domElement.style.cursor = 'default';

    if (d.slot) {
      const ghost = d.ghost;
      if (ghost) this.scene.remove(ghost);
      if (!d.moved) this.pick(d.slot.item.id);
      else if (this.overBasket(e)) {
        this.commit(d.slot, ghost?.position.clone() ?? this.basket.position.clone(), ghost?.rotation.clone() ?? new THREE.Euler(), ghost?.scale.x ?? 1);
      }
    } else if (!d.moved && this.overBasket(e)) {
      this.cb.onBasket();
    }
    this.wake();
  };

  private onCancel = () => {
    if (this.drag?.ghost) this.scene.remove(this.drag.ghost);
    this.drag = null;
    this.wake();
  };

  private onLeave = () => {
    if (this.drag) return;
    this.parallax = 0;
    this.highlighted = null;
    this.cb.onActive(null, false);
    this.wake();
  };

  /**
   * Where the focused pack sits, relative to its slot. It grows from its own
   * base on screen (so its price card stays readable) and is nudged back in if
   * that would push it out of the frame.
   */
  private zoomPose(slot: Slot) {
    const { x0, x1, y0, y1 } = this.bounds;
    const near = (this.cameraDistance - FRONT_Z - ZOOM_Z) / (this.cameraDistance - FRONT_Z);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const { x, y } = slot.group.position;
    const seenY = Math.min(y, y1 - 0.12 - PACK_H * ZOOM);
    return {
      x: (x - cx) * near + cx - x,
      y: (seenY - cy) * near + cy - y,
      scale: ZOOM * near,
    };
  }

  private placeScreen() {
    if (!this.screen) return;
    const { x, y0, y1, w, z } = this.screenBox;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    const at = (px: number, py: number) => {
      const v = new THREE.Vector3(px, py, z).project(this.camera);
      return [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height];
    };
    const [left, top] = at(x, y1);
    const [right] = at(x + w, y1);
    const [, bottom] = at(x, y0);
    const style = this.screen.style;
    style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    style.width = `${(right - left).toFixed(1)}px`;
    style.height = `${(bottom - top).toFixed(1)}px`;
    style.fontSize = `${((right - left) / 22.5).toFixed(2)}px`;
    style.visibility = 'visible';
  }

  // ----------------------------------------------------------------- frames

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  private placeCamera() {
    const { x0, x1, y0, y1 } = this.bounds;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const front = this.stacked ? 1.6 : 0.8;
    const dist = front + Math.max((y1 - y0) / 2 / half, (x1 - x0) / 2 / (half * this.camera.aspect));
    this.cameraDistance = dist;
    this.camera.position.set(cx + Math.sin(this.yaw) * dist, cy + dist * 0.07, Math.cos(this.yaw) * dist);
    this.camera.lookAt(cx, cy, 0);
  }

  /** Renders only while something is moving, so an idle page costs nothing. */
  private wake() {
    if (this.frame || this.disposed) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-11 * dt);
    let moving = false;
    const ease = (from: number, to: number) => {
      const next = from + (to - from) * k;
      if (Math.abs(to - next) < 0.001) return to;
      moving = true;
      return next;
    };

    // The camera settles slower than everything else, so it feels weighty
    const yawGoal = this.yawTarget + this.parallax;
    this.yaw += (yawGoal - this.yaw) * (this.reducedMotion ? 1 : 1 - Math.exp(-3.5 * dt));
    if (Math.abs(yawGoal - this.yaw) > 0.0008) moving = true;
    this.basketBump = ease(this.basketBump, 0);
    this.basket.scale.set(1 + this.basketBump * 0.05, 1 - this.basketBump * 0.05, 1 + this.basketBump * 0.05);

    // Focusing one product dims the rest of the display around it
    const focus = this.slots.find((s) => s.item.id === this.highlighted && s.remaining > 0);
    this.roomLight = ease(this.roomLight, focus ? 0.55 : 1);
    for (const lamp of this.lamps) lamp.intensity = LAMP * this.roomLight;

    for (const s of this.slots) {
      if (s.hold > 0) {
        s.hold = Math.max(0, s.hold - dt);
        moving = true;
      }
      s.light = ease(s.light, !focus || focus === s ? 1 : 0.5);
      s.materials[0].color.setScalar(s.light);
      s.card.color.setScalar(s.light);
      s.shift = ease(s.shift, 0);
      s.lift = ease(s.lift, focus === s && s.hold === 0 ? 1 : 0);
      const zoom = this.zoomPose(s);
      const dragged = this.drag?.slot === s && this.drag.ghost ? 1 : 0;
      s.copies.forEach((mesh, i) => {
        mesh.visible = i < s.remaining && i >= dragged;
        const lead = i === 0 ? s.lift : 0;
        mesh.position.set(
          lead * zoom.x,
          lead * zoom.y,
          FRONT_Z - i * COPY_GAP - s.shift * (1 - lead) + lead * ZOOM_Z
        );
        mesh.scale.setScalar(1 + lead * (zoom.scale - 1));
        mesh.rotation.set(0, lead * -0.08, 0);
      });
    }

    for (const p of this.packs) {
      const rest = this.restPose(p.place);
      if (p.leaving) {
        const s = ease(p.mesh.scale.x, 0);
        p.mesh.scale.setScalar(s);
        p.mesh.position.y += dt * 1.5;
        continue;
      }
      if (p.t < 1) {
        p.t = Math.min(1, p.t + dt / 0.65);
        moving = true;
        if (p.t === 1) {
          this.basketBump = 1;
          this.sounds.drop();
        }
      }
      const e = easeInOut(p.t);
      p.mesh.position.lerpVectors(p.from, rest.pos, e);
      const arc = Math.sin(Math.PI * p.t);
      const span = p.from.distanceTo(rest.pos);
      p.mesh.position.y += arc * Math.min(0.9, span * 0.25);
      p.mesh.position.z += arc * Math.min(1, span * 0.25);
      p.mesh.rotation.set(
        THREE.MathUtils.lerp(p.fromRot.x, rest.rot.x, e),
        THREE.MathUtils.lerp(p.fromRot.y, rest.rot.y, e),
        THREE.MathUtils.lerp(p.fromRot.z, rest.rot.z, e)
      );
      p.mesh.scale.setScalar(THREE.MathUtils.lerp(p.fromScale, BASKET_PACK_SCALE, e));
    }
    this.packs = this.packs.filter((p) => {
      const done = (p.leaving && p.mesh.scale.x === 0) || (p.place < 0 && p.t === 1);
      if (done) this.scene.remove(p.mesh);
      return !done;
    });

    this.placeCamera();
    this.placeScreen();
    this.renderer.render(this.scene, this.camera);
    if ((moving || this.basketBump > 0) && !this.frame) this.frame = requestAnimationFrame(this.tick);
  };
}
