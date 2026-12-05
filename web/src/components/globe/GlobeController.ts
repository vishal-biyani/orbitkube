import Globe, { type GlobeInstance } from 'globe.gl';
import * as THREE from 'three';
import type { AppState, Station, TracksResponse } from '../../api';
import { subsolarPoint } from '../../lib/sun';
import { satStatus, type SatStatus } from '../../lib/status';
import { C } from '../../lib/colors';

const R = 100; // globe.gl radius
const EARTH_KM = 6371;
const ALT_SCALE = 1.25; // slight exaggeration so orbits read at a glance
const TRACK_SPAN = 95; // minutes of ground track before/after now

const vertexShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec2 vUv;
  void main() {
    vNormal = normalize(mat3(modelMatrix) * normal);
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const fragmentShader = /* glsl */ `
  uniform sampler2D dayTexture;
  uniform sampler2D nightTexture;
  uniform vec3 sunDirection;
  varying vec3 vNormal;
  varying vec2 vUv;
  void main() {
    float i = dot(normalize(vNormal), normalize(sunDirection));
    vec3 day = texture2D(dayTexture, vUv).rgb;
    vec3 night = texture2D(nightTexture, vUv).rgb;
    day = pow(day, vec3(1.08)) * 0.92;
    night = night * vec3(1.05, 0.92, 0.72) * 1.35 + vec3(0.012, 0.02, 0.045);
    float b = smoothstep(-0.10, 0.14, i);
    vec3 col = mix(night, day, b);
    float tw = exp(-pow(i / 0.07, 2.0));
    col += vec3(1.0, 0.42, 0.18) * 0.10 * tw;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function cart(lat: number, lng: number, alt = 0): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((90 - lng) * Math.PI) / 180;
  const r = R * (1 + alt);
  return new THREE.Vector3(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

function glowTexture(): THREE.Texture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.25)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  return t;
}

function ringTexture(): THREE.Texture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,1)';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(s / 2, s / 2, s / 2 - 8, 0, Math.PI * 2);
  g.stroke();
  return new THREE.CanvasTexture(c);
}

/** Great-circle point at angular distance d (deg) and bearing b (deg) from (lat,lng). */
function destination(lat: number, lng: number, d: number, b: number): [number, number] {
  const r = Math.PI / 180;
  const φ1 = lat * r;
  const λ1 = lng * r;
  const δ = d * r;
  const θ = b * r;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return [φ2 / r, λ2 / r];
}

function statusHex(s: SatStatus): string {
  if (s.connectivity === 'ContactMissed') return C.red;
  if (s.connectivity === 'InContact') return C.cyan;
  return C.green;
}

interface SatObj {
  id: string;
  name: string;
  group: THREE.Group;
  glow: THREE.Sprite;
  core: THREE.Mesh;
  hit: THREE.Mesh;
  ring: THREE.Sprite;
  label: HTMLDivElement;
  pos: THREE.Vector3;
  altKm: number;
  color: string;
}

interface BeamObj {
  line: THREE.Line;
  packet: THREE.Sprite;
}

export interface GlobeCallbacks {
  onSelect: (satId: string) => void;
}

export class GlobeController {
  globe: GlobeInstance;
  private root = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private sats = new Map<string, SatObj>();
  private stationLabels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private stationGroup = new THREE.Group();
  private beams = new Map<string, BeamObj>();
  private trackPast: THREE.Line;
  private trackNext: THREE.Line;
  private orbitNext: THREE.Line;
  private trackKey = '';
  private st: AppState | null = null;
  private tracks: TracksResponse | null = null;
  private selected: string | null = null;
  private hovered: string | null = null;
  private status = new Map<string, SatStatus>();
  private lastStatusAt = -1;
  private lastStatusWall = 0;
  private raf = 0;
  private glowTex = glowTexture();
  private ringTex = ringTexture();
  private raycaster = new THREE.Raycaster();
  private downAt: { x: number; y: number } | null = null;
  follow = false;

  constructor(
    private el: HTMLElement,
    private labelLayer: HTMLElement,
    private getNow: () => number,
    private cb: GlobeCallbacks,
  ) {
    const loader = new THREE.TextureLoader();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        dayTexture: { value: loader.load('/textures/earth-blue-marble.jpg') },
        nightTexture: { value: loader.load('/textures/earth-night.jpg') },
        sunDirection: { value: new THREE.Vector3(1, 0, 0) },
      },
      vertexShader,
      fragmentShader,
    });

    this.globe = new Globe(el, { animateIn: false })
      .globeMaterial(this.material)
      .backgroundColor('rgba(0,0,0,0)')
      .backgroundImageUrl('/textures/night-sky.png')
      .showAtmosphere(true)
      .atmosphereColor('#4aa8ff')
      .atmosphereAltitude(0.17)
      .showGraticules(true)
      .enablePointerInteraction(false);
    this.globe.pointOfView({ lat: 25, lng: 10, altitude: 1.95 }, 0);
    const controls = this.globe.controls();
    controls.minDistance = 140;
    controls.maxDistance = 700;
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.8;

    this.globe.scene().add(this.root);
    this.root.add(this.stationGroup);

    const mkLine = (color: string, opacity: number, width = 1) =>
      new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity, linewidth: width, depthWrite: false }));
    this.trackPast = mkLine(C.cyan, 0.22);
    this.trackNext = mkLine(C.cyan, 0.9);
    this.orbitNext = mkLine('#9fe9ff', 0.28);
    this.root.add(this.trackPast, this.trackNext, this.orbitNext);

    const canvas = this.globe.renderer().domElement;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerleave', this.onLeave);

    this.loop();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    const canvas = this.globe.renderer().domElement;
    canvas.removeEventListener('pointerdown', this.onDown);
    canvas.removeEventListener('pointerup', this.onUp);
    canvas.removeEventListener('pointermove', this.onMove);
    canvas.removeEventListener('pointerleave', this.onLeave);
    this.globe._destructor();
    this.labelLayer.innerHTML = '';
    this.el.innerHTML = '';
  }

  resize(w: number, h: number) {
    this.globe.width(w).height(h);
  }

  setData(st: AppState, tracks: TracksResponse | null) {
    const satsChanged = !this.st || this.st.satellites.map((s) => s.id).join() !== st.satellites.map((s) => s.id).join();
    const stationsChanged = !this.st || this.st.stations !== st.stations;
    this.st = st;
    this.tracks = tracks;
    this.lastStatusAt = -1;
    if (satsChanged) this.buildSats();
    if (stationsChanged) this.buildStations(st.stations);
  }

  setSelected(id: string | null) {
    if (this.selected === id) return;
    this.selected = id;
    this.trackKey = '';
    this.sats.forEach((o) => this.styleSat(o));
    if (this.follow && id) this.flyTo(id);
  }

  flyTo(id: string) {
    const ll = this.latLngAlt(id, this.getNow());
    if (ll) this.globe.pointOfView({ lat: ll[0], lng: ll[1], altitude: Math.max(1.6, this.globe.pointOfView().altitude) }, 900);
  }

  /* ---------- building ---------- */
  private buildSats() {
    this.sats.forEach((o) => {
      this.root.remove(o.group);
      o.label.remove();
    });
    this.sats.clear();
    for (const s of this.st!.satellites) {
      const group = new THREE.Group();
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, color: C.green, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      glow.scale.set(9, 9, 1);
      const core = new THREE.Mesh(new THREE.SphereGeometry(1.0, 16, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      const hit = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData.satId = s.id;
      const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.ringTex, color: C.cyan, transparent: true, depthWrite: false, opacity: 0 }));
      ring.scale.set(10, 10, 1);
      group.add(glow, core, hit, ring);
      this.root.add(group);
      const label = document.createElement('div');
      label.className = 'sat-label small';
      label.textContent = s.name;
      this.labelLayer.appendChild(label);
      const o: SatObj = { id: s.id, name: s.name, group, glow, core, hit, ring, label, pos: new THREE.Vector3(), altKm: s.orbit.altKm, color: C.green };
      this.sats.set(s.id, o);
      this.styleSat(o);
    }
  }

  private buildStations(stations: Station[]) {
    this.stationGroup.clear();
    this.stationLabels.forEach((l) => l.el.remove());
    this.stationLabels = [];
    const diamondGeo = new THREE.OctahedronGeometry(1.3, 0);
    const mat = new THREE.MeshBasicMaterial({ color: C.cyan });
    const ringMat = new THREE.LineBasicMaterial({ color: C.cyan, transparent: true, opacity: 0.28, depthWrite: false });
    const altKm = this.st?.satellites[0]?.orbit.altKm ?? 550;
    for (const s of stations) {
      const p = cart(s.lat, s.lon, 0.012);
      const m = new THREE.Mesh(diamondGeo, mat);
      m.position.copy(p);
      m.lookAt(0, 0, 0);
      m.scale.set(1, 1, 1.6);
      this.stationGroup.add(m);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, color: C.cyan, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      halo.position.copy(p);
      halo.scale.set(6, 6, 1);
      this.stationGroup.add(halo);
      // visibility mask ring: Earth-central angle for minElev at constellation altitude
      const eps = (s.minElevDeg * Math.PI) / 180;
      const lam = Math.acos((EARTH_KM / (EARTH_KM + altKm)) * Math.cos(eps)) - eps;
      const lamDeg = (lam * 180) / Math.PI;
      const pts: THREE.Vector3[] = [];
      for (let b = 0; b <= 360; b += 6) {
        const [la, lo] = destination(s.lat, s.lon, lamDeg, b);
        pts.push(cart(la, lo, 0.003));
      }
      this.stationGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat));
      const el = document.createElement('div');
      el.className = 'sat-label small';
      el.style.color = C.cyan;
      el.textContent = s.code;
      this.labelLayer.appendChild(el);
      this.stationLabels.push({ el, pos: p });
    }
  }

  private styleSat(o: SatObj) {
    const sel = o.id === this.selected;
    const hov = o.id === this.hovered;
    (o.glow.material as THREE.SpriteMaterial).color.set(o.color);
    o.glow.scale.setScalar(sel ? 14 : hov ? 12 : 10);
    o.core.scale.setScalar(sel ? 1.25 : 1);
    (o.ring.material as THREE.SpriteMaterial).opacity = sel ? 0.9 : 0;
    o.label.className = `sat-label ${sel ? 'sel' : hov ? '' : 'small'}`;
  }

  /* ---------- per-frame ---------- */
  private latLngAlt(id: string, t: number): [number, number, number] | null {
    const tr = this.tracks?.tracks[id];
    if (!tr || tr.length === 0) return null;
    const step = this.tracks!.stepMin || 1;
    const fi = Math.max(0, Math.min(tr.length - 1, t / step));
    return tr[Math.floor(fi)];
  }

  private posAt(id: string, t: number, out: THREE.Vector3): boolean {
    const tr = this.tracks?.tracks[id];
    if (!tr || tr.length === 0) return false;
    const step = this.tracks!.stepMin || 1;
    const fi = Math.max(0, Math.min(tr.length - 1, t / step));
    const i0 = Math.floor(fi);
    const i1 = Math.min(tr.length - 1, i0 + 1);
    const f = fi - i0;
    const a = tr[i0];
    const b = tr[i1];
    // interpolate on the sphere (handles longitude wrap)
    const va = cart(a[0], a[1], 0).normalize();
    const vb = cart(b[0], b[1], 0).normalize();
    const v = va.lerp(vb, f).normalize();
    const alt = (a[2] * (1 - f) + b[2] * f) / EARTH_KM;
    out.copy(v).multiplyScalar(R * (1 + alt * ALT_SCALE));
    return true;
  }

  private updateTrack(now: number) {
    const id = this.selected;
    const minute = Math.floor(now);
    const key = `${id}|${minute}`;
    if (key === this.trackKey) return;
    this.trackKey = key;
    const tr = id ? this.tracks?.tracks[id] : null;
    if (!tr) {
      this.trackPast.visible = this.trackNext.visible = this.orbitNext.visible = false;
      return;
    }
    const past: THREE.Vector3[] = [];
    const next: THREE.Vector3[] = [];
    const orbit: THREE.Vector3[] = [];
    const step = this.tracks!.stepMin || 1;
    const i0 = Math.max(0, Math.floor((now - TRACK_SPAN) / step));
    const iN = Math.floor(now / step);
    const i1 = Math.min(tr.length - 1, Math.ceil((now + TRACK_SPAN) / step));
    for (let i = i0; i <= iN; i++) past.push(cart(tr[i][0], tr[i][1], 0.004));
    const cur = new THREE.Vector3();
    if (this.posAt(id!, now, cur)) {
      const g = cur.clone().setLength(R * 1.004);
      past.push(g);
      next.push(g);
      orbit.push(cur.clone());
    }
    for (let i = iN + 1; i <= i1; i++) {
      next.push(cart(tr[i][0], tr[i][1], 0.004));
      orbit.push(cart(tr[i][0], tr[i][1], (tr[i][2] / EARTH_KM) * ALT_SCALE));
    }
    const set = (l: THREE.Line, pts: THREE.Vector3[]) => {
      l.geometry.dispose();
      l.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      l.visible = pts.length > 1;
    };
    set(this.trackPast, past);
    set(this.trackNext, next);
    set(this.orbitNext, orbit);
  }

  private updateBeams(now: number, wall: number) {
    const st = this.st!;
    const active = new Set<string>();
    for (const [satId, s] of this.status) {
      if (s.connectivity !== 'InContact' || !s.contact) continue;
      const stn = st.stations.find((x) => x.id === s.contact!.stationId);
      const so = this.sats.get(satId);
      if (!stn || !so) continue;
      active.add(satId);
      let b = this.beams.get(satId);
      if (!b) {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
          new THREE.LineBasicMaterial({ color: C.cyan, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
        );
        const packet = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: this.glowTex, color: '#bff4ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
        );
        packet.scale.set(3.2, 3.2, 1);
        this.root.add(line, packet);
        b = { line, packet };
        this.beams.set(satId, b);
      }
      const gs = cart(stn.lat, stn.lon, 0.012);
      const pos = b.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, so.pos.x, so.pos.y, so.pos.z);
      pos.setXYZ(1, gs.x, gs.y, gs.z);
      pos.needsUpdate = true;
      b.line.geometry.computeBoundingSphere();
      (b.line.material as THREE.LineBasicMaterial).opacity = 0.45 + 0.4 * Math.sin(wall / 160 + satId.length);
      const f = ((wall / 900 + satId.charCodeAt(satId.length - 1) * 0.13) % 1 + 1) % 1;
      b.packet.position.copy(so.pos).lerp(gs, f);
    }
    for (const [id, b] of this.beams) {
      if (!active.has(id)) {
        this.root.remove(b.line, b.packet);
        b.line.geometry.dispose();
        this.beams.delete(id);
      }
    }
    void now;
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.st) return;
    const now = this.getNow();
    const wall = performance.now();
    // sun
    const sp = subsolarPoint(new Date(Date.parse(this.st.epoch) + now * 60000));
    (this.material.uniforms.sunDirection.value as THREE.Vector3).copy(cart(sp.lat, sp.lng, 0).normalize());

    // statuses at ~8 Hz
    if (wall - this.lastStatusWall > 120 || this.lastStatusAt < 0) {
      this.lastStatusWall = wall;
      this.lastStatusAt = now;
      for (const s of this.st.satellites) {
        const ss = satStatus(this.st, s.id, now);
        this.status.set(s.id, ss);
        const o = this.sats.get(s.id);
        if (o) {
          const c = statusHex(ss);
          if (c !== o.color) {
            o.color = c;
            this.styleSat(o);
          }
        }
      }
    }

    const camPos = this.globe.camera().position;
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    const v = new THREE.Vector3();
    for (const o of this.sats.values()) {
      if (this.posAt(o.id, now, o.pos)) {
        o.group.position.copy(o.pos);
        o.group.visible = true;
      } else o.group.visible = false;
      if (o.id === this.selected) {
        const sc = 9 + Math.sin(wall / 300) * 1.2;
        o.ring.scale.set(sc, sc, 1);
      }
      // label
      const visible = o.pos.dot(camPos) > R * R * 1.02;
      v.copy(o.pos).project(this.globe.camera());
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      if (visible && v.z < 1 && x > -50 && x < w + 50 && y > -20 && y < h + 20) {
        o.label.style.display = '';
        o.label.style.transform = `translate(${x + 9}px, ${y - 8}px)`;
      } else o.label.style.display = 'none';
    }
    for (const l of this.stationLabels) {
      const vis = l.pos.dot(camPos) > R * R;
      v.copy(l.pos).project(this.globe.camera());
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      if (vis) {
        l.el.style.display = '';
        l.el.style.transform = `translate(${x + 6}px, ${y - 4}px)`;
      } else l.el.style.display = 'none';
    }
    this.updateTrack(now);
    this.updateBeams(now, wall);

    if (this.follow && this.selected) {
      const ll = this.latLngAlt(this.selected, now);
      if (ll) {
        const pov = this.globe.pointOfView();
        let dl = ll[1] - pov.lng;
        dl = ((dl + 540) % 360) - 180;
        this.globe.pointOfView({ lat: pov.lat + (ll[0] * 0.6 - pov.lat) * 0.04, lng: pov.lng + dl * 0.04, altitude: pov.altitude }, 0);
      }
    }
  };

  /* ---------- picking ---------- */
  private pick(e: PointerEvent): string | null {
    const canvas = this.globe.renderer().domElement;
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.globe.camera());
    const hits = this.raycaster.intersectObjects([...this.sats.values()].map((o) => o.hit), false);
    for (const h of hits) {
      const id = h.object.userData.satId as string;
      const o = this.sats.get(id)!;
      if (o.pos.dot(this.globe.camera().position) > R * R) return id;
    }
    return null;
  }
  private onDown = (e: PointerEvent) => {
    this.downAt = { x: e.clientX, y: e.clientY };
  };
  private onUp = (e: PointerEvent) => {
    if (!this.downAt) return;
    const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y);
    this.downAt = null;
    if (moved > 4) return;
    const id = this.pick(e);
    if (id) this.cb.onSelect(id);
  };
  private onMove = (e: PointerEvent) => {
    if (this.downAt) return;
    const id = this.pick(e);
    if (id !== this.hovered) {
      const prev = this.hovered;
      this.hovered = id;
      if (prev && this.sats.get(prev)) this.styleSat(this.sats.get(prev)!);
      if (id && this.sats.get(id)) this.styleSat(this.sats.get(id)!);
      this.globe.renderer().domElement.style.cursor = id ? 'pointer' : '';
    }
  };
  private onLeave = () => {
    if (this.hovered) {
      const prev = this.hovered;
      this.hovered = null;
      if (this.sats.get(prev)) this.styleSat(this.sats.get(prev)!);
    }
  };
}
